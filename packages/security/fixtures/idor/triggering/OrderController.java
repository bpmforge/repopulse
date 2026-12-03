@RestController
public class OrderController {
  private final OrderRepository orders;

  @GetMapping("/orders/{id}")
  public Order get(@PathVariable Long id) {
    // ruleid: bpm-idor-spring
    return orders.findById(id).orElseThrow();
  }

  @DeleteMapping("/orders/{orderId}")
  public void delete(@PathVariable("orderId") long orderId) {
    // ruleid: bpm-idor-spring
    orders.deleteById(orderId);
  }
}
