package main

import "strings"

func near(m map[string]string) string {
	return strings.ToUpper(m["GET"])
}
