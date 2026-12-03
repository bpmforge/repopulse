### Missing authorization (compare each handler with its neighbours)

The code map found the routes and auth guards listed below. For every route
handler in the code shown:

- **Compare it with its neighbours.** If the other handlers in the file (or
  the same router) carry a guard, a role check or an ownership check and this
  one does not, that gap is the finding. Quote the unguarded handler's line.
- **Object ownership.** A handler that loads, changes or deletes a record by
  an id from the URL, query or body must tie the record to the caller: the
  lookup filters by the signed-in user, or the code checks the owner before
  using it. Being signed in is not enough: any user can change the id.
- **Function-level access.** An admin or bulk action (delete, export, role
  change, list of every user) needs a role guard, not just a login.

Not a finding: a public route that serves public data (a health check, a
product list, a login page); a handler whose guard is in the list below even
if it is not in the code shown; a lookup already filtered by the user.
