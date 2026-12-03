using System.Collections.Generic;

public class Near
{
    // An attribute that is not a route or a guard, and a dictionary lookup.
    [Obsolete("x")]
    public string Get(Dictionary<string, string> d) => d["/orders"];
}
