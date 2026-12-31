//! Build the embedded AngelScript runtime.
//!
//! The engine is vendored under `native/angelscript` (2.38.0, zlib licence) so the
//! build is reproducible offline and no system package is required. Everything is
//! compiled into one static library together with the C ABI shim in
//! `native/oli_as_shim.cpp`.

use std::path::{Path, PathBuf};

fn main() {
    let native = PathBuf::from("native");
    let engine = native.join("angelscript/sdk/angelscript");
    let addon = native.join("angelscript/sdk/add_on/scriptstdstring");

    for watched in [&native, &engine, &addon] {
        println!("cargo:rerun-if-changed={}", watched.display());
    }

    let mut build = cc::Build::new();
    build
        .cpp(true)
        .std("c++17")
        .include(engine.join("include"))
        .include(&addon)
        .include(&native)
        // Upstream carries a lot of intentional warnings; ours are checked by
        // clippy on the Rust side instead.
        .warnings(false)
        .file(native.join("oli_as_shim.cpp"))
        .file(addon.join("scriptstdstring.cpp"));

    let sources = engine.join("source");
    let mut compiled = 0;
    let entries = std::fs::read_dir(&sources).unwrap_or_else(|error| {
        panic!(
            "cannot read the vendored AngelScript sources at {}: {error}",
            sources.display()
        )
    });
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("cpp") {
            build.file(&path);
            compiled += 1;
        }
    }
    if compiled < 30 {
        panic!(
            "expected the vendored AngelScript sources in {}, found {compiled} .cpp files",
            sources.display()
        );
    }

    build.compile("oli_angelscript");
    println!("cargo:rustc-link-lib=dylib=stdc++");

    if !Path::new(&native.join("oli_as_shim.cpp")).is_file() {
        panic!("the AngelScript shim is missing from {}", native.display());
    }
}
