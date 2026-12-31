#include "oli_as_shim.h"

#include "angelscript.h"
#include "scriptstdstring.h"

#include <cctype>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>

struct OliAsVm {
  asIScriptEngine *engine = nullptr;
  oli_tool_fn tool = nullptr;
  oli_log_fn log_fn = nullptr;
  void *user = nullptr;
  std::map<std::string, std::string> ctx;
  std::string last_message;
  // The first hard error is the one worth reporting; later messages are often
  // follow-on information like "While parsing statement block".
  std::string first_error;

  // Budget state for the run in progress.
  int max_lines = 0;
  int timeout_ms = 0;
  int lines = 0;
  bool aborted_for_budget = false;
  std::chrono::steady_clock::time_point started;
};

namespace {

// The VM executes on the thread that called oli_as_vm_run, so a thread-local is
// enough to reach it from the bound script functions.
thread_local OliAsVm *g_active = nullptr;

char *dup_string(const std::string &text) {
  char *copy = static_cast<char *>(std::malloc(text.size() + 1));
  if (copy) {
    std::memcpy(copy, text.c_str(), text.size() + 1);
  }
  return copy;
}

std::string invoke_tool_binding(const std::string &tool, const std::string &args_json) {
  OliAsVm *vm = g_active;
  if (!vm || !vm->tool) {
    return std::string();
  }
  const char *result = vm->tool(vm->user, tool.c_str(), args_json.c_str());
  return result ? std::string(result) : std::string();
}

// Any script that builds a JSON argument needs these two: escaping is not
// optional once the value comes from the user, and reading a field back out of
// the args the host passed in is the only way to see the caller's request.
std::string json_escape_binding(const std::string &text) {
  std::string out;
  out.reserve(text.size() + 8);
  for (char c : text) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (static_cast<unsigned char>(c) < 0x20) {
          char buffer[7];
          std::snprintf(buffer, sizeof(buffer), "\\u%04x", c);
          out += buffer;
        } else {
          out += c;
        }
    }
  }
  return out;
}

// Flat, string-valued lookup: enough for tool arguments, and it never pretends
// to parse more than it can ("\"key\": \"value\"" or "\"key\":value").
std::string json_field_binding(const std::string &json, const std::string &key) {
  const std::string needle = "\"" + key + "\"";
  std::string::size_type at = json.find(needle);
  while (at != std::string::npos) {
    std::string::size_type cursor = at + needle.size();
    while (cursor < json.size() && std::isspace(static_cast<unsigned char>(json[cursor]))) {
      ++cursor;
    }
    if (cursor < json.size() && json[cursor] == ':') {
      ++cursor;
      while (cursor < json.size() && std::isspace(static_cast<unsigned char>(json[cursor]))) {
        ++cursor;
      }
      if (cursor < json.size() && json[cursor] == '"') {
        ++cursor;
        std::string value;
        while (cursor < json.size() && json[cursor] != '"') {
          if (json[cursor] == '\\' && cursor + 1 < json.size()) {
            ++cursor;
          }
          value += json[cursor];
          ++cursor;
        }
        return value;
      }
      std::string::size_type end = cursor;
      while (end < json.size() && json[end] != ',' && json[end] != '}' && json[end] != ']') {
        ++end;
      }
      std::string value = json.substr(cursor, end - cursor);
      while (!value.empty() && std::isspace(static_cast<unsigned char>(value.back()))) {
        value.pop_back();
      }
      return value;
    }
    at = json.find(needle, at + 1);
  }
  return std::string();
}

void log_binding(const std::string &level, const std::string &message) {
  OliAsVm *vm = g_active;
  if (!vm || !vm->log_fn) {
    return;
  }
  vm->log_fn(vm->user, level.c_str(), message.c_str());
}

std::string get_ctx_binding(const std::string &key) {
  OliAsVm *vm = g_active;
  if (!vm) {
    return std::string();
  }
  auto found = vm->ctx.find(key);
  return found == vm->ctx.end() ? std::string() : found->second;
}

// asCALL_CDECL_OBJLAST for the engine's message callback means the signature is
// (const asSMessageInfo *, void *), not (engine, message, void *).
void message_callback(const asSMessageInfo *info, void *obj) {
  auto *vm = static_cast<OliAsVm *>(obj);
  if (!vm || !info) {
    return;
  }
  const char *kind = info->type == asMSGTYPE_ERROR         ? "error"
                     : info->type == asMSGTYPE_WARNING     ? "warning"
                     : info->type == asMSGTYPE_INFORMATION ? "info"
                                                           : "message";
  std::string text = std::string(kind) + " at line " + std::to_string(info->row) + ": " +
                     (info->message ? info->message : "");
  vm->last_message = text;
  if (info->type == asMSGTYPE_ERROR && vm->first_error.empty()) {
    vm->first_error = text;
  }
}

// Runs before each script line: the only place a long-running script can be
// stopped without killing the host.
void line_callback(asIScriptContext *context, void *obj) {
  auto *vm = static_cast<OliAsVm *>(obj);
  if (!vm) {
    return;
  }
  vm->lines += 1;

  bool over_lines = vm->max_lines > 0 && vm->lines > vm->max_lines;
  bool over_time = false;
  if (vm->timeout_ms > 0) {
    auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                       std::chrono::steady_clock::now() - vm->started)
                       .count();
    over_time = elapsed > vm->timeout_ms;
  }
  if (over_lines || over_time) {
    vm->aborted_for_budget = true;
    vm->last_message = over_lines ? "script exceeded its line budget"
                                  : "script exceeded its time budget";
    context->Abort();
  }
}

}  // namespace

extern "C" {

OliAsVm *oli_as_vm_new(oli_tool_fn tool, oli_log_fn log_fn, void *user) {
  auto *vm = new OliAsVm();
  vm->engine = asCreateScriptEngine(ANGELSCRIPT_VERSION);
  if (!vm->engine) {
    delete vm;
    return nullptr;
  }
  vm->tool = tool;
  vm->log_fn = log_fn;
  vm->user = user;
  vm->engine->SetMessageCallback(asFUNCTION(message_callback), vm, asCALL_CDECL_OBJLAST);

  RegisterStdString(vm->engine);
  vm->engine->RegisterGlobalFunction("string invoke_tool(const string &in, const string &in)",
                                     asFUNCTION(invoke_tool_binding), asCALL_CDECL);
  vm->engine->RegisterGlobalFunction("void log(const string &in, const string &in)",
                                     asFUNCTION(log_binding), asCALL_CDECL);
  vm->engine->RegisterGlobalFunction("string get_ctx(const string &in)",
                                     asFUNCTION(get_ctx_binding), asCALL_CDECL);
  vm->engine->RegisterGlobalFunction("string json_escape(const string &in)",
                                     asFUNCTION(json_escape_binding), asCALL_CDECL);
  vm->engine->RegisterGlobalFunction("string json_field(const string &in, const string &in)",
                                     asFUNCTION(json_field_binding), asCALL_CDECL);
  return vm;
}

void oli_as_vm_free(OliAsVm *vm) {
  if (!vm) {
    return;
  }
  if (vm->engine) {
    vm->engine->ShutDownAndRelease();
  }
  delete vm;
}

void oli_as_vm_set_ctx(OliAsVm *vm, const char *key, const char *value) {
  if (!vm || !key) {
    return;
  }
  vm->ctx[key] = value ? value : "";
}

int oli_as_vm_run(OliAsVm *vm, const char *source, const char *entry, const char *arg0,
                  const char *arg1, int max_lines, int timeout_ms, char **out, char **err) {
  if (out) {
    *out = nullptr;
  }
  if (err) {
    *err = nullptr;
  }
  if (!vm || !vm->engine || !source) {
    if (err) {
      *err = dup_string("the script engine is not available");
    }
    return OLI_AS_RUNTIME_ERROR;
  }

  auto fail = [&](int code, const std::string &message) {
    if (err) {
      *err = dup_string(message);
    }
    return code;
  };

  vm->engine->DiscardModule("skill");
  asIScriptModule *module = vm->engine->GetModule("skill", asGM_ALWAYS_CREATE);
  vm->last_message.clear();
  vm->first_error.clear();
  if (module->AddScriptSection("skill.as", source, std::strlen(source)) < 0) {
    return fail(OLI_AS_COMPILE_ERROR, "could not add the script section");
  }
  if (module->Build() < 0) {
    std::string message = !vm->first_error.empty()
                              ? vm->first_error
                              : (vm->last_message.empty() ? "the script did not compile"
                                                          : vm->last_message);
    return fail(OLI_AS_COMPILE_ERROR, message);
  }

  asIScriptFunction *function = nullptr;
  if (entry && std::strlen(entry) > 0) {
    function = module->GetFunctionByDecl(entry);
    if (!function) {
      function = module->GetFunctionByName(entry);
    }
  }
  if (!function) {
    return fail(OLI_AS_NO_ENTRY, std::string("entry not found: ") + (entry ? entry : ""));
  }

  asIScriptContext *context = vm->engine->CreateContext();
  if (!context) {
    return fail(OLI_AS_RUNTIME_ERROR, "could not create a script context");
  }
  if (context->Prepare(function) < 0) {
    context->Release();
    return fail(OLI_AS_RUNTIME_ERROR, "could not prepare the entry point");
  }

  // AngelScript copies value-type arguments when the call is made, but the
  // source objects must outlive Execute().
  std::string first = arg0 ? arg0 : "";
  std::string second = arg1 ? arg1 : "";
  if (function->GetParamCount() > 0) {
    context->SetArgObject(0, &first);
  }
  if (function->GetParamCount() > 1) {
    context->SetArgObject(1, &second);
  }

  vm->max_lines = max_lines;
  vm->timeout_ms = timeout_ms;
  vm->lines = 0;
  vm->aborted_for_budget = false;
  vm->started = std::chrono::steady_clock::now();
  context->SetLineCallback(asFUNCTION(line_callback), vm, asCALL_CDECL_OBJLAST);

  g_active = vm;
  int state = context->Execute();
  g_active = nullptr;

  if (state == asEXECUTION_ABORTED) {
    std::string message = vm->aborted_for_budget && !vm->last_message.empty()
                              ? vm->last_message
                              : "the script was aborted";
    context->Release();
    return fail(OLI_AS_BUDGET_EXCEEDED, message);
  }
  if (state != asEXECUTION_FINISHED) {
    const char *exception = context->GetExceptionString();
    std::string message = exception && std::strlen(exception) > 0
                              ? std::string("script error: ") + exception
                              : "the script did not finish";
    if (!vm->last_message.empty()) {
      message += " (" + vm->last_message + ")";
    }
    context->Release();
    return fail(OLI_AS_RUNTIME_ERROR, message);
  }

  std::string result;
  if (function->GetReturnTypeId() != asTYPEID_VOID) {
    void *address = context->GetReturnAddress();
    if (address) {
      result = *static_cast<std::string *>(address);
    }
  }
  context->Release();

  if (out) {
    *out = dup_string(result);
  }
  return OLI_AS_OK;
}

void oli_as_string_free(char *text) { std::free(text); }

const char *oli_as_version(void) { return ANGELSCRIPT_VERSION_STRING; }

}  // extern "C"
