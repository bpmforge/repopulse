package main

import (
	"database/sql"
	"html"
	"os/exec"

	"github.com/gin-gonic/gin"
)

var db *sql.DB

func main() {
	r := gin.Default()
	// ruleid: bpm-fact-auth-gin
	r.Use(AuthRequired())
	// ruleid: bpm-fact-route-gin
	r.GET("/items/:id", func(c *gin.Context) {
		// ruleid: bpm-fact-sink-sql-go
		rows, _ := db.Query("SELECT * FROM items WHERE id = " + c.Param("id"))
		defer rows.Close()
		// ruleid: bpm-fact-sink-cmd-go
		_ = exec.Command("sh", "-c", c.Query("cmd")).Run()
		// ruleid: bpm-fact-sanitizer-go
		c.String(200, html.EscapeString(c.Query("q")))
	})
	r.Run()
}

func AuthRequired() gin.HandlerFunc { return func(c *gin.Context) {} }
