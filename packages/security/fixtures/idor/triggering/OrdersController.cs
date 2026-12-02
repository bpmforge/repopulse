[ApiController]
[Route("api/[controller]")]
public class OrdersController : ControllerBase
{
    [HttpGet("{id}")]
    public async Task<ActionResult<Order>> Get(int id)
    {
        // ruleid: bpm-idor-aspnet
        var order = await _db.Orders.FindAsync(id);
        return order;
    }
}
