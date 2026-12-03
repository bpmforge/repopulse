### Rust: unsafe and FFI

- **Unchecked `unsafe`** — `from_raw_parts`, `get_unchecked`, `set_len`,
  `transmute` or pointer arithmetic whose length or index comes from input
  with no bound checked before it.
- **FFI ownership** — `CString::from_raw` / `Box::from_raw` on a pointer this
  side did not create, or twice; `as_ptr()` on a temporary `CString` that is
  dropped before C uses it.
- **Unsound `Send`/`Sync`** — `unsafe impl Send/Sync` on a type holding a raw
  pointer or `Rc` with no stated reason.
- **Panics on input across FFI** — `unwrap`/indexing on input inside an
  `extern "C"` function (unwinding across FFI is undefined behaviour).
- **Uninitialised memory** — `mem::uninitialized`, `MaybeUninit::assume_init`
  before every field is written.

Safe Rust that cannot overflow a buffer is not a memory finding; an `unsafe` block with a checked bound in the code shown is not one either.
