package demo;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import org.apache.commons.text.StringEscapeUtils;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AccountController {
  private Connection conn;

  // ruleid: bpm-fact-route-spring
  @GetMapping("/accounts/{id}")
  public String account(String id) throws Exception {
    Statement st = conn.createStatement();
    // ruleid: bpm-fact-sink-sql-java
    ResultSet rs = st.executeQuery("SELECT * FROM accounts WHERE id = " + id);
    // ruleid: bpm-fact-sanitizer-java
    return StringEscapeUtils.escapeHtml4(rs.getString(1));
  }

  // ruleid: bpm-fact-auth-spring
  @PreAuthorize("hasRole('ADMIN')")
  public void purge(String name) throws Exception {
    // ruleid: bpm-fact-sink-cmd-java
    Runtime.getRuntime().exec("purge " + name);
  }
}
