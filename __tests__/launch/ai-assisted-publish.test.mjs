import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
test("AI route fails closed and claims quota before provider",()=>{
 const r=read("app/api/marketplace/ai-assist/route.ts");
 assert.match(r,/VERCEL_ENV !== "preview"/);
 assert.match(r,/AI_PUBLISH_ALLOWED_USER_IDS/);
 assert.ok(r.indexOf('rpc("claim_listing_ai_slot_v1"')<r.indexOf('await suggestListingFromPhotos('));
 assert.match(r,/allowed!==true/);
});
test("shared quota is serialized and restricted",()=>{
 const q=read("docs/pilot/sql/231_listing_ai_quota_candidate.sql");
 assert.match(q,/pg_advisory_xact_lock/);
 assert.match(q,/v_total >= 30/);
 assert.match(q,/coalesce\(v_user_count,0\)>=3/);
 assert.match(q,/grant execute .* to service_role/);
});
test("visual engine sanitizes and bounds output",()=>{
 const r=read("lib/marketplace/ai-listing-suggestion.ts");
 assert.match(r,/await normalizePhoto/);
 assert.match(r,/max_completion_tokens: 1200/);
 assert.match(r,/store: false/);
});
test("late suggestions do not replace edited draft or price",()=>{
 const f=read("components/marketplace/new-listing-form.tsx");
 const a=f.slice(f.indexOf("const handleAiAssist"),f.indexOf("const persistDraftPhotos"));
 assert.match(a,/revision !== aiRevision.current/);
 assert.match(a,/!title.trim\(\)/);
 assert.doesNotMatch(a,/setPrice\(|setSelectedCondition\(|setIsDonation\(/);
 assert.match(f,/NEXT_PUBLIC_AI_PUBLISH_PILOT === "true"/);
});
