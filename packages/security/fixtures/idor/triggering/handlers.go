package api

import "github.com/gin-gonic/gin"

func GetOrder(c *gin.Context) {
	var order Order
	id := c.Param("id")
	// ruleid: bpm-idor-gin
	db.First(&order, id)
	c.JSON(200, order)
}
