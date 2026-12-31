# Vendored AngelScript

AngelCode Scripting Library 2.38.0, vendored unmodified from the upstream
release at <https://www.angelcode.com/angelscript/>.

Vendored rather than fetched so `cargo build` works with no network and no
system package. `build.rs` compiles every `sdk/angelscript/source/*.cpp` plus
`sdk/add_on/scriptstdstring` and the C ABI shim in `../oli_as_shim.cpp` into one
static library.

Licence: zlib, © 2003-2025 Andreas Jonsson. The notice is carried in every
vendored header, as its terms require; do not strip it.
