### Java: web applications

- **XXE** — `DocumentBuilderFactory`, `SAXParserFactory`, `XMLInputFactory` or
  `TransformerFactory` parsing request data without disabling DTDs and
  external entities.
- **Deserialization** — `ObjectInputStream.readObject`, `XMLDecoder`, or
  Jackson default typing on data from a request, file upload or message.
- **Injection** — JDBC `Statement`, JPA/HQL `createQuery`, LDAP filters or
  `Runtime.exec`/`ProcessBuilder` built by concatenating request values.
- **Missing authorization** — a Spring `@RequestMapping`/`@GetMapping` or
  JAX-RS method that reads or changes another user's record by id with no
  `@PreAuthorize`/`@Secured` or ownership check its neighbours have.
- **Path traversal and open redirect** — `new File(base, param)` or
  `sendRedirect(param)` without normalising or allow-listing.
- **Template and expression injection** — SpEL, OGNL or a template engine
  evaluating a request value.

A `PreparedStatement` with `?` placeholders is the safe form, not a finding.
