package main

import (
	_ "embed"
	"strings"
)

//go:embed version.txt
var applicationVersion string

func applicationTitle() string {
	return "小黑猫wiki_" + strings.TrimSpace(applicationVersion)
}
