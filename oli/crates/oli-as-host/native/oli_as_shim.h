// C ABI over the embedded AngelScript VM.
//
// The Rust side owns the sandbox policy; this shim owns the script engine. A
// script can only reach the outside world through the functions bound here
// (`invoke_tool`, `log`, `get_ctx`, `json_escape`, `json_field`), and every tool
// call goes through `oli_tool_fn`, which the host implements as "ask the
// permission gate, then run the tool".
//
// Every run is bounded twice: by a line budget and by a wall-clock timeout, both
// checked in the VM's line callback so a runaway `while(true)` is aborted instead
// of hanging the host.

#ifndef OLI_AS_SHIM_H
#define OLI_AS_SHIM_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct OliAsVm OliAsVm;

/// Called for `invoke_tool(tool, args_json)`. Must return a NUL-terminated string
/// that stays valid until the callback returns; the shim copies it immediately.
typedef const char *(*oli_tool_fn)(void *user, const char *tool, const char *args_json);

/// Called for `log(level, message)`.
typedef void (*oli_log_fn)(void *user, const char *level, const char *message);

/// Return codes from `oli_as_vm_run`.
enum {
  OLI_AS_OK = 0,
  OLI_AS_COMPILE_ERROR = 1,
  OLI_AS_RUNTIME_ERROR = 2,
  OLI_AS_BUDGET_EXCEEDED = 3,
  OLI_AS_NO_ENTRY = 4
};

/// Create a VM. Returns NULL if the engine cannot start.
OliAsVm *oli_as_vm_new(oli_tool_fn tool, oli_log_fn log_fn, void *user);
void oli_as_vm_free(OliAsVm *vm);

/// Set a value readable from the script via `get_ctx(key)`.
void oli_as_vm_set_ctx(OliAsVm *vm, const char *key, const char *value);

/// Compile and run `entry` from `source`. The entry may be a full declaration
/// (`string on_tool(const string &in, const string &in)`) or a bare name, in which
/// case that declaration is looked up first and the bare name second.
///
/// On success returns OLI_AS_OK and, when `out` is non-NULL, stores a malloc'd
/// copy of the script's return value. On failure returns a non-zero code and
/// stores a malloc'd message in `err`. Free both with `oli_as_string_free`.
int oli_as_vm_run(OliAsVm *vm, const char *source, const char *entry, const char *arg0,
                  const char *arg1, int max_lines, int timeout_ms, char **out, char **err);

void oli_as_string_free(char *text);

/// The AngelScript version string this shim was built against.
const char *oli_as_version(void);

#ifdef __cplusplus
}
#endif

#endif
