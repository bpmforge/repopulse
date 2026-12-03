### C and C++: memory safety

- **Unbounded copy** — `strcpy`, `strcat`, `sprintf`, `gets`, or `memcpy`/`memmove`
  whose length comes from input, into a fixed-size buffer.
- **Off-by-one and missing terminator** — a loop to `<= len`, `strncpy` that
  can leave the buffer without `'\0'`, a size that forgets the terminator.
- **Integer overflow in a size** — `malloc(n * size)` or `len + k` from input
  with no overflow check before it allocates or indexes.
- **Use after free / double free** — a pointer used or freed again after
  `free`/`delete` on the same path, or a reference kept to a destroyed object.
- **Format string** — `printf(buf)` or `syslog(prio, buf)` with a buffer that
  is not a literal.
- **Unchecked return** — `malloc`, `read`, `recv` results used without a check.

Report only what the shown code does; a size checked elsewhere in the code shown is not a finding.
