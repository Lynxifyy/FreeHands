// AngelScript entry point for the repo-triage skill.
//
// Contract: string on_tool(const string &in tool, const string &in args_json)
// Bound globals: invoke_tool(tool, args_json), log(level, message),
//                get_ctx(key), json_escape(text), json_field(json, key)
//
// The manifest's declarative chain is the fallback; while this file exists and
// compiles, it runs instead, so the search below is the skill's real logic.

string on_tool(const string &in tool, const string &in args_json)
{
    string query = json_field(args_json, "query");
    if (query.isEmpty())
    {
        query = json_field(args_json, "text");
    }
    if (query.isEmpty())
    {
        log("info", "repo-triage: no query in " + args_json);
        return "{\"paths\":[],\"reason\":\"no query\"}";
    }

    log("info", "repo-triage: searching for " + query);
    return invoke_tool("search_text", "{\"query\":\"" + json_escape(query) + "\",\"limit\":5}");
}
