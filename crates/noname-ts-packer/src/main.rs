use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use oxc::allocator::Allocator;
use oxc::codegen::{Codegen, CodegenOptions};
use oxc::parser::Parser;
use oxc::semantic::SemanticBuilder;
use oxc::span::SourceType;
use oxc::transformer::{TransformOptions, Transformer};

fn minify_codegen_opts() -> CodegenOptions {
    CodegenOptions::minify()
}

fn transpile_ts(src_path: &Path) -> Result<String, String> {
    let source_text = fs::read_to_string(src_path)
        .map_err(|e| format!("read {}: {e}", src_path.display()))?;
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(src_path).unwrap_or_else(|_| SourceType::ts());

    let parsed = Parser::new(&allocator, &source_text, source_type).parse();
    if !parsed.errors.is_empty() {
        let msgs: Vec<String> = parsed.errors.iter().map(|e| format!("{e}")).collect();
        return Err(format!("parse {}: {}", src_path.display(), msgs.join("; ")));
    }

    let mut program = parsed.program;
    let semantic = SemanticBuilder::new().build(&program);
    let scoping = semantic.semantic.into_scoping();

    let mut options = TransformOptions::default();
    options.typescript.only_remove_type_imports = false;
    let ret = Transformer::new(&allocator, src_path, &options)
        .build_with_scoping(scoping, &mut program);
    if !ret.errors.is_empty() {
        let msgs: Vec<String> = ret.errors.iter().map(|e| format!("{e}")).collect();
        return Err(format!("transform {}: {}", src_path.display(), msgs.join("; ")));
    }

    let printed = Codegen::new().with_options(minify_codegen_opts()).build(&program);
    Ok(printed.code)
}

fn minify_js_file(src_path: &Path) -> Result<Option<String>, String> {
    let source_text = fs::read_to_string(src_path)
        .map_err(|e| format!("read {}: {e}", src_path.display()))?;
    let allocator = Allocator::default();
    /* Try ESM first, then fall back to classic Script (e.g. character/rank.js, noname.js) */
    let parsed = Parser::new(&allocator, &source_text, SourceType::mjs()).parse();
    if !parsed.errors.is_empty() {
        let alloc2 = Allocator::default();
        let parsed2 = Parser::new(&alloc2, &source_text, SourceType::cjs()).parse();
        if !parsed2.errors.is_empty() {
            return Ok(None);
        }
        let printed = Codegen::new().with_options(minify_codegen_opts()).build(&parsed2.program);
        return Ok(Some(printed.code));
    }
    let printed = Codegen::new().with_options(minify_codegen_opts()).build(&parsed.program);
    Ok(Some(printed.code))
}

fn walk_ext(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("readdir {}: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("entry: {e}"))?;
        let path = entry.path();
        let name = entry.file_name();
        let name_s = name.to_string_lossy();
        if name_s == "node_modules" || name_s == ".git" || name_s == "dist" || name_s == "typings" {
            continue;
        }
        if path.is_dir() {
            walk_ext(&path, ext, out)?;
        } else if name_s.ends_with(ext) && !name_s.ends_with(".d.ts") {
            out.push(path);
        }
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() >= 3 && args[1] == "--minify-dir" {
        let dir = PathBuf::from(&args[2]);
        let mut files = Vec::new();
        if let Err(e) = walk_ext(&dir, ".js", &mut files) {
            eprintln!("error: {e}");
            std::process::exit(1);
        }
        files.sort();
        let mut raw_tot = 0usize;
        let mut min_tot = 0usize;
        let mut ok = 0usize;
        let mut skipped = 0usize;
        for path in &files {
            let orig = fs::metadata(path).map(|m| m.len() as usize).unwrap_or(0);
            raw_tot += orig;
            match minify_js_file(path) {
                Ok(Some(code)) if code.len() < orig => {
                    min_tot += code.len();
                    fs::write(path, code).unwrap();
                    ok += 1;
                }
                Ok(_) => {
                    min_tot += orig;
                    skipped += 1;
                }
                Err(_) => {
                    min_tot += orig;
                    skipped += 1;
                }
            }
        }
        let saved_pct = if raw_tot > 0 { 100.0 * (raw_tot - min_tot) as f64 / raw_tot as f64 } else { 0.0 };
        println!("noname-ts-packer --minify-dir: minified {ok} JS files ({skipped} kept): {:.2} MiB -> {:.2} MiB (-{saved_pct:.1}%)",
                 raw_tot as f64 / 1048576.0, min_tot as f64 / 1048576.0);
        return;
    }

    if args.len() < 3 {
        eprintln!("Usage: noname-ts-packer <src-core-dir> <out-dir> | --minify-dir <js-dir>");
        std::process::exit(2);
    }
    let src_root = PathBuf::from(&args[1]);
    let out_root = PathBuf::from(&args[2]);

    let mut files = Vec::new();
    if let Err(e) = walk_ext(&src_root, ".ts", &mut files) {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
    files.sort();

    let mut ok = 0usize;
    let mut failed = 0usize;
    for path in &files {
        let rel = path.strip_prefix(&src_root).unwrap();
        if rel.starts_with("scripts") || rel == Path::new("vite.config.ts") {
            continue;
        }
        match transpile_ts(path) {
            Ok(js) => {
                let mut out_rel = rel.to_path_buf();
                out_rel.set_extension("js");
                let dest = out_root.join(&out_rel);
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent).unwrap();
                }
                fs::write(&dest, js).unwrap();
                ok += 1;
            }
            Err(e) => {
                eprintln!("FAIL: {e}");
                failed += 1;
            }
        }
    }
    println!("noname-ts-packer: transpiled+minified {ok} TypeScript files ({failed} failed) -> {}", out_root.display());
    if failed > 0 {
        std::process::exit(1);
    }
}
