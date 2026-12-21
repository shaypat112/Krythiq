import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const addMemberRoute = await readFile(new URL("../api/teams/add-member/route.ts", import.meta.url), "utf8");

test("team member addition uses an atomic manager-authorized function", () => {
  assert.match(addMemberRoute, /rpc\/add_team_member_by_user_id/);
  assert.match(addMemberRoute, /adminSupabaseFetch\(profileLookup\)/);
});
