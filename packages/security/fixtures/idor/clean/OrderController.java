@RestController
public class OrderController {
  private final OrderRepository orders;

  @PreAuthorize("hasRole('ADMIN')")
  @GetMapping("/admin/orders/{id}")
  public Order adminGet(@PathVariable Long id) {
    return orders.findById(id).orElseThrow();
  }

  @GetMapping("/orders/{id}")
  public Order get(@PathVariable Long id, Principal principal) {
    return orders.findByIdAndOwner(id, principal.getName()).orElseThrow();
  }

  @GetMapping("/mine/{id}")
  public Order mine(@PathVariable Long id, @AuthenticationPrincipal User me) {
    Order o = orders.findById(id).orElseThrow();
    if (!o.getOwnerId().equals(me.getId())) throw new AccessDeniedException("not yours");
    return o;
  }

  @GetMapping("/countries/{code}")
  public Country country(@PathVariable String code) {
    return countries.get(code);
  }
}
