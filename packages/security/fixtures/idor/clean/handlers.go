package api

import "github.com/gin-gonic/gin"

func GetOrder(c *gin.Context) {
	var order Order
	userID := c.GetString("userID")
	db.Where("user_id = ?", userID).First(&order, c.Param("id"))
	c.JSON(200, order)
}

func GetCountry(c *gin.Context) {
	var country Country
	db.First(&country, "code = ?", "NZ")
	c.JSON(200, country)
}
