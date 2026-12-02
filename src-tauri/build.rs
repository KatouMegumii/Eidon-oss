//! 内部连接器按**目录在不在**接入（OS-05）：`../connectors-internal/rust` 存在、且没设
//! `EIDON_PUBLIC=1` 时打开 `cfg(eidon_internal)`，内核用 `#[path]` 把它当成自己的模块编进来。
//! 公开仓库没有这个目录，自然就是公开版；私有仓库设 `EIDON_PUBLIC=1` 可以验公开版。

use std::path::Path;

fn main() {
    println!("cargo::rustc-check-cfg=cfg(eidon_internal)");
    println!("cargo::rerun-if-env-changed=EIDON_PUBLIC");
    let entry = Path::new("../connectors-internal/rust/mod.rs");
    let public = std::env::var("EIDON_PUBLIC").is_ok_and(|v| v == "1");
    // 只在目录在时盯它：盯一个不存在的路径会让 cargo 每次都重跑构建脚本。
    if entry.exists() {
        println!("cargo::rerun-if-changed=../connectors-internal/rust/mod.rs");
    }
    if entry.exists() && !public {
        println!("cargo::rustc-cfg=eidon_internal");
    }
    tauri_build::build()
}
