using System.Data.SqlClient;
using System.Diagnostics;
using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

// ruleid: bpm-fact-auth-aspnet
[Authorize]
public class OrdersController : Controller
{
    // ruleid: bpm-fact-route-aspnet
    [HttpGet("/orders/{id}")]
    public IActionResult Show(string id)
    {
        // ruleid: bpm-fact-sink-sql-csharp
        var cmd = new SqlCommand("SELECT * FROM orders WHERE id = " + id);
        // ruleid: bpm-fact-sanitizer-csharp
        var safe = WebUtility.HtmlEncode(id);
        // ruleid: bpm-fact-sink-cmd-csharp
        Process.Start("lpr", id);
        return Ok(safe);
    }
}

public static class Api
{
    public static void Map(WebApplication app)
    {
        // ruleid: bpm-fact-route-aspnet
        app.MapGet("/ping", () => "pong");
    }
}
