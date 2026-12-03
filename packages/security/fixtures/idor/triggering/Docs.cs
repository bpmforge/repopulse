public class DocsController : Controller
{
    [HttpGet]
    public IActionResult Show(int docId)
    {
        // ruleid: bpm-idor-aspnet
        var doc = _db.Docs.FirstOrDefault(d => d.Id == docId);
        return View(doc);
    }
}
