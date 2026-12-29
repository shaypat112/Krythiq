import { createHash } from "node:crypto";
import ts from "typescript";

import { findingFingerprint } from "./report.ts";
import type { AnalysisDiagnostic, DependencyGraph, SourceInput } from "./types.ts";

export type CloneCategory = "exact" | "renamed" | "near" | "responsibility";

export type CloneMember = {
  file: string;
  symbol: string;
  startLine: number;
  endLine: number;
  tokenCount: number;
};

export type CloneFamily = {
  familyId: string;
  category: CloneCategory;
  canonical: CloneMember;
  members: CloneMember[];
  matchedTokens: number;
  similarity: number;
  methodology: string;
  duplicationExtent: number;
  consolidationOpportunity: string;
  unsafeReasons: string[];
};

export type CloneDetectionOptions = {
  minCloneTokens?: number;
  nearSimilarity?: number;
  includeNear?: boolean;
  includeResponsibility?: boolean;
};

type CloneUnit = CloneMember & {
  exactTokens: string[];
  renamedTokens: string[];
  exactHash: string;
  renamedHash: string;
  shingles: string[];
  imports: string[];
  calls: string[];
  generated: boolean;
  boilerplate: boolean;
};

const DEFAULT_MIN_TOKENS = 24;
const DEFAULT_NEAR_SIMILARITY = 0.7;
const SHINGLE_SIZE = 5;
const WINDOW_SIZE = 4;

export function detectCloneFamilies(input: {
  files: SourceInput[];
  graph: DependencyGraph;
  reachable: Set<string>;
  diagnostics: AnalysisDiagnostic[];
  options?: CloneDetectionOptions;
}) {
  const minCloneTokens = input.options?.minCloneTokens ?? DEFAULT_MIN_TOKENS;
  const nearSimilarity = input.options?.nearSimilarity ?? DEFAULT_NEAR_SIMILARITY;
  const units = collectCloneUnits(input.files, input.graph, input.reachable, minCloneTokens);
  const families: CloneFamily[] = [];

  const renamedFamilies = groupByHash(
    units,
    "renamed",
    (unit) => unit.renamedHash,
    "Parser-aware identifier and literal normalization that preserves operators and control flow.",
  ).map((family) => {
    const members = units.filter((unit) => family.members.some((member) => sameMember(member, unit)));
    const exact = members.every((unit) => unit.exactHash === members[0].exactHash);
    return exact
      ? toFamily(members, "exact", 1, members[0].tokenCount, "Exact token identity after comment and whitespace normalization.")
      : family;
  });
  families.push(...renamedFamilies);

  if (input.options?.includeNear !== false) {
    families.push(...detectNearClones(units, families, nearSimilarity, minCloneTokens));
  }
  if (input.options?.includeResponsibility) {
    families.push(...detectResponsibilityOverlap(units, families));
  }

  const caveats = [
    ...input.diagnostics.map((item) => item.message),
    "Similarity scores measure token or structural overlap. They are not a probability of behavioral equivalence.",
    "Generated files, fixtures, and obvious boilerplate are excluded from clone families.",
  ].filter((item, index, values) => values.indexOf(item) === index).slice(0, 8);

  const findings = families.flatMap((family) => family.members.slice(1).map((member) => ({
    schemaVersion: 1 as const,
    fingerprint: findingFingerprint(findingType(family.category), member.file, `${member.symbol}:${family.familyId}`),
    file: member.file,
    line: member.startLine,
    severity: "low" as const,
    score: family.category === "responsibility" ? 20 : 30,
    type: findingType(family.category),
    symbol: member.symbol,
    message: messageFor(family, member),
    suggestion: "Compare behavior, side effects, and callers before consolidating these implementations.",
    source: "code-graph" as const,
    category: "code" as const,
    confidence: family.category === "responsibility" ? "low" as const : family.category === "near" ? "medium" as const : "medium" as const,
    evidence: [
      `Clone family ${family.familyId} (${family.category}).`,
      `Matched ${family.matchedTokens} tokens with similarity ${family.similarity.toFixed(2)} using ${family.methodology}`,
      `Canonical comparison location: ${family.canonical.file}:${family.canonical.startLine} (${family.canonical.symbol}).`,
      family.consolidationOpportunity,
    ],
    caveats: [...caveats, ...family.unsafeReasons],
    suggestedAction: "review-for-consolidation" as const,
    autoFixSafe: false as const,
    relatedLocations: family.members
      .filter((item) => !sameMember(item, member))
      .map((item) => ({ file: item.file, symbol: item.symbol, line: item.startLine })),
    technicalDetails: `${family.methodology} Extent covers ${family.duplicationExtent} implementations. This is deterministic clone evidence, not proof that the copies behave the same.`,
  })));

  return {
    families: families.sort((a, b) => b.duplicationExtent - a.duplicationExtent || a.familyId.localeCompare(b.familyId)),
    findings: findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
  };
}

function collectCloneUnits(files: SourceInput[], graph: DependencyGraph, reachable: Set<string>, minCloneTokens: number) {
  const byPath = new Map(files.map((file) => [file.path.replaceAll("\\", "/"), file]));
  const units: CloneUnit[] = [];
  for (const moduleFacts of graph.modules.values()) {
    if (!reachable.has(moduleFacts.path) || moduleFacts.generated || isNoisyPath(moduleFacts.path)) continue;
    const source = byPath.get(moduleFacts.path);
    if (!source) continue;
    const scriptKind = scriptKindFor(moduleFacts.path);
    const sourceFile = ts.createSourceFile(moduleFacts.path, source.content, ts.ScriptTarget.Latest, true, scriptKind);
    const visit = (node: ts.Node) => {
      const name = namedFunction(node);
      if (name) {
        const text = functionBodyText(node, sourceFile);
        const exactTokens = tokenize(text, scriptKind, "exact");
        if (exactTokens.length >= minCloneTokens) {
          const renamedTokens = tokenize(text, scriptKind, "renamed");
          units.push({
            file: moduleFacts.path,
            symbol: name,
            startLine: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            endLine: sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
            tokenCount: exactTokens.length,
            exactTokens,
            renamedTokens,
            exactHash: hashTokens(exactTokens),
            renamedHash: hashTokens(renamedTokens),
            shingles: winnow(renamedTokens),
            imports: moduleFacts.edges.flatMap((edge) => edge.specifier ? [edge.specifier] : []),
            calls: collectCalls(node),
            generated: moduleFacts.generated,
            boilerplate: isBoilerplate(name, exactTokens),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return units.filter((unit) => !unit.boilerplate);
}

function groupByHash(units: CloneUnit[], category: CloneCategory, key: (unit: CloneUnit) => string, methodology: string) {
  const groups = new Map<string, CloneUnit[]>();
  for (const unit of units) {
    const group = groups.get(key(unit)) ?? [];
    group.push(unit);
    groups.set(key(unit), group);
  }
  return [...groups.values()]
    .filter((group) => group.length >= 2)
    .map((group) => toFamily(group, category, 1, group[0].tokenCount, methodology));
}

const MAX_BUCKET_SIZE = 40;
const MAX_PAIR_COMPARISONS = 4_000;

function detectNearClones(units: CloneUnit[], existing: CloneFamily[], threshold: number, minCloneTokens: number) {
  const claimed = new Set(existing.flatMap((family) => family.members.map(memberKey)));
  const candidates = units;
  const index = new Map<string, number[]>();
  candidates.forEach((unit, position) => {
    for (const shingle of unit.shingles) {
      const bucket = index.get(shingle) ?? [];
      if (bucket.length < MAX_BUCKET_SIZE) bucket.push(position);
      index.set(shingle, bucket);
    }
  });

  const parent = candidates.map((_, index) => index);
  const find = (value: number): number => parent[value] === value ? value : (parent[value] = find(parent[value]));
  const union = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  const scores = new Map<string, number>();

  let comparisons = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    const seen = new Set<number>();
    for (const shingle of candidates[i].shingles) {
      for (const other of index.get(shingle) ?? []) {
        if (other <= i || seen.has(other)) continue;
        seen.add(other);
        comparisons += 1;
        if (comparisons > MAX_PAIR_COMPARISONS) break;
        const shingleScore = Math.max(
          shingleSimilarity(candidates[i].shingles, candidates[other].shingles),
          shingleContainment(candidates[i].shingles, candidates[other].shingles),
        );
        const similarity = shingleScore >= threshold
          ? shingleScore
          : Math.max(shingleScore, tokenOverlap(candidates[i].renamedTokens, candidates[other].renamedTokens));
        if (similarity < threshold) continue;
        if (Math.min(candidates[i].tokenCount, candidates[other].tokenCount) < minCloneTokens) continue;
        union(i, other);
        scores.set(`${i}:${other}`, similarity);
      }
    }
  }

  const groups = new Map<number, number[]>();
  candidates.forEach((_, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(index);
    groups.set(root, group);
  });

  return [...groups.values()]
    .filter((group) => group.length >= 2)
    .map((group) => {
      const members = group.map((index) => candidates[index]);
      if (members.every((member) => claimed.has(memberKey(member)))) return null;
      const pairScores = group.flatMap((left, leftIndex) => group.slice(leftIndex + 1).map((right) => scores.get(`${Math.min(left, right)}:${Math.max(left, right)}`) ?? threshold));
      const similarity = pairScores.reduce((sum, value) => sum + value, 0) / pairScores.length;
      return toFamily(members, "near", similarity, Math.min(...members.map((member) => member.tokenCount)), "Winnowed renamed-token shingles with Jaccard candidate scoring.");
    })
    .filter((family): family is CloneFamily => family !== null);
}

function detectResponsibilityOverlap(units: CloneUnit[], existing: CloneFamily[]) {
  const claimed = new Set(existing.flatMap((family) => family.members.map(memberKey)));
  const candidates = units.filter((unit) => !claimed.has(memberKey(unit)) && unit.calls.length >= 2);
  const families: CloneFamily[] = [];
  const used = new Set<string>();
  for (let i = 0; i < candidates.length; i += 1) {
    if (used.has(memberKey(candidates[i]))) continue;
    const group = [candidates[i]];
    for (let j = i + 1; j < candidates.length; j += 1) {
      if (used.has(memberKey(candidates[j]))) continue;
      const sharedImports = intersection(candidates[i].imports, candidates[j].imports);
      const sharedCalls = intersection(candidates[i].calls, candidates[j].calls);
      if (sharedImports.length >= 1 && sharedCalls.length >= 2) group.push(candidates[j]);
    }
    if (group.length < 2) continue;
    group.forEach((unit) => used.add(memberKey(unit)));
    families.push(toFamily(
      group,
      "responsibility",
      0.5,
      Math.min(...group.map((unit) => unit.tokenCount)),
      "Shared imports and repeated call patterns. This is a candidate overlap, not a proven clone.",
    ));
  }
  return families;
}

function toFamily(units: CloneUnit[], category: CloneCategory, similarity: number, matchedTokens: number, methodology: string): CloneFamily {
  const members = [...units]
    .sort((a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine)
    .map((unit) => ({ file: unit.file, symbol: unit.symbol, startLine: unit.startLine, endLine: unit.endLine, tokenCount: unit.tokenCount }));
  const familyId = createHash("sha256").update(members.map(memberKey).join("|")).digest("hex").slice(0, 16);
  const crossFile = new Set(members.map((member) => member.file)).size > 1;
  return {
    familyId,
    category,
    canonical: members[0],
    members,
    matchedTokens,
    similarity,
    methodology,
    duplicationExtent: members.length,
    consolidationOpportunity: crossFile
      ? "Cross-file copies are the strongest consolidation candidates after behavior is compared."
      : "Same-file copies may be intentional local helpers; review callers before merging.",
    unsafeReasons: [
      "Consolidation can be unsafe when copies diverged in validation, logging, or side effects.",
      category === "responsibility" ? "Responsibility overlap is a review candidate, not evidence of copied source." : "Renamed or edited copies can hide meaningful behavioral differences.",
    ],
  };
}

function tokenize(source: string, scriptKind: ts.ScriptKind, mode: "exact" | "renamed") {
  const languageVariant = scriptKind === ts.ScriptKind.JSX || scriptKind === ts.ScriptKind.TSX ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, languageVariant, source);
  const tokens: string[] = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SlashToken || token === ts.SyntaxKind.SlashEqualsToken) {
      token = scanner.reScanSlashToken();
    }
    if (mode === "renamed") {
      if (token === ts.SyntaxKind.Identifier) tokens.push("$id");
      else if (token === ts.SyntaxKind.StringLiteral || token === ts.SyntaxKind.NoSubstitutionTemplateLiteral || token === ts.SyntaxKind.RegularExpressionLiteral) tokens.push("$str");
      else if (token === ts.SyntaxKind.NumericLiteral || token === ts.SyntaxKind.BigIntLiteral) tokens.push("$num");
      else tokens.push(ts.tokenToString(token) ?? scanner.getTokenText());
    } else {
      tokens.push(scanner.getTokenText());
    }
  }
  return tokens;
}

function winnow(tokens: string[]) {
  if (tokens.length < SHINGLE_SIZE) return [hashTokens(tokens)];
  const hashes: string[] = [];
  for (let index = 0; index <= tokens.length - SHINGLE_SIZE; index += 1) {
    hashes.push(hashTokens(tokens.slice(index, index + SHINGLE_SIZE)));
  }
  const selected: string[] = [];
  for (let index = 0; index <= hashes.length - WINDOW_SIZE; index += 1) {
    const window = hashes.slice(index, index + WINDOW_SIZE);
    selected.push([...window].sort()[0]);
  }
  return [...new Set(selected)];
}

function shingleSimilarity(left: string[], right: string[]) {
  const a = new Set(left);
  const b = new Set(right);
  const intersectionSize = [...a].filter((value) => b.has(value)).length;
  const unionSize = new Set([...a, ...b]).size;
  return unionSize === 0 ? 0 : intersectionSize / unionSize;
}

function shingleContainment(left: string[], right: string[]) {
  const a = new Set(left);
  const b = new Set(right);
  const intersectionSize = [...a].filter((value) => b.has(value)).length;
  const smaller = Math.min(a.size, b.size);
  return smaller === 0 ? 0 : intersectionSize / smaller;
}

function tokenOverlap(left: string[], right: string[]) {
  const limit = 400;
  const a = left.slice(0, limit);
  const b = right.slice(0, limit);
  const previous = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const nextDiagonal = previous[j];
      previous[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(previous[j], previous[j - 1]);
      diagonal = nextDiagonal;
    }
  }
  return previous[b.length] / Math.max(a.length, b.length, 1);
}

function collectCalls(node: ts.Node) {
  const calls = new Set<string>();
  const visit = (current: ts.Node) => {
    if (ts.isCallExpression(current)) {
      if (ts.isIdentifier(current.expression)) calls.add(current.expression.text);
      else if (ts.isPropertyAccessExpression(current.expression)) calls.add(current.expression.name.text);
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  return [...calls].sort();
}

function functionBodyText(node: ts.Node, sourceFile: ts.SourceFile) {
  if (ts.isFunctionDeclaration(node) && node.body) return node.body.getText(sourceFile);
  if (ts.isMethodDeclaration(node) && node.body) return node.body.getText(sourceFile);
  if (ts.isVariableDeclaration(node) && node.initializer) {
    if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) {
      return node.initializer.body.getText(sourceFile);
    }
  }
  return node.getText(sourceFile);
}

function namedFunction(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name) return node.name.text;
  if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) return node.name.text;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) return node.name.text;
  return null;
}

function hashTokens(tokens: string[]) {
  return createHash("sha256").update(tokens.join(" ")).digest("hex");
}

function isNoisyPath(filePath: string) {
  return /(?:^|\/)(?:fixtures?|__fixtures__|__mocks__|vendor|generated|__generated__)(?:\/|$)/i.test(filePath);
}

function isBoilerplate(name: string, tokens: string[]) {
  return /^(?:constructor|render|ngOnInit|componentDidMount)$/.test(name);
}

function findingType(category: CloneCategory) {
  if (category === "exact") return "EXACT_DUPLICATE_CLONE" as const;
  if (category === "renamed") return "DUPLICATE_IMPLEMENTATION_CANDIDATE" as const;
  if (category === "near") return "NEAR_DUPLICATE_CLONE" as const;
  return "RESPONSIBILITY_OVERLAP_CANDIDATE" as const;
}

function messageFor(family: CloneFamily, member: CloneMember) {
  if (family.category === "exact") return `${member.symbol} is an exact copy of another implementation`;
  if (family.category === "renamed") return `${member.symbol} duplicates another reachable implementation`;
  if (family.category === "near") return `${member.symbol} is a near-duplicate of another implementation`;
  return `${member.symbol} overlaps another implementation's imports and call pattern`;
}

function memberKey(member: { file: string; symbol: string; startLine: number }) {
  return `${member.file}:${member.symbol}:${member.startLine}`;
}

function sameMember(left: { file: string; symbol: string; startLine: number }, right: { file: string; symbol: string; startLine: number }) {
  return memberKey(left) === memberKey(right);
}

function intersection(left: string[], right: string[]) {
  const values = new Set(right);
  return left.filter((item) => values.has(item));
}

function scriptKindFor(filePath: string) {
  if (/\.tsx$/i.test(filePath)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(filePath)) return ts.ScriptKind.JSX;
  if (/\.[cm]?ts$/i.test(filePath)) return ts.ScriptKind.TS;
  return ts.ScriptKind.JS;
}
