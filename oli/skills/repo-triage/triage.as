// AngelScript entry point for the repo-triage skill.
//
// This file is the place for logic a declarative step chain cannot express: the
// manifest's [[tools]] chain runs first (search_text -> read_file), then this
// script decides what to do with the result. See ../README.md for how the host
// reports whether a VM is available in your build.

void on_load(SkillContext@ ctx)
{
    ctx.log("repo-triage loaded");
}

void on_turn(SkillContext@ ctx, TurnRequest@ request)
{
    if (request.intent == "search_code")
    {
        // Re-rank hits so files under src/ win over generated output.
        ctx.prefer_path_prefix("src/");
    }
}
