fn main() {
    println!("cargo:rustc-check-cfg=cfg(contact_debug)");
    let pre = env!("CARGO_PKG_VERSION_PRE");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && pre.strip_prefix("debug.").is_some_and(|s| {
            !s.starts_with('0') && s.parse::<u32>().is_ok_and(|n| n.to_string() == s)
        })
    {
        println!("cargo:rustc-cfg=contact_debug");
    }
    tauri_build::build()
}
