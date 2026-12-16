package rocobin

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// DefaultAESKey is the default UE4 Pak AES-256 key for Roco Kingdom World client paks
// (from JieLeo/RocoTactics / whoisnian/CUE4Parse rocom branch).
const DefaultAESKey = "0x34254D23E47299B3B7F6C4CFDE9BD0688703446D9D8F37B2EBDDDE5B06ED5ADF"

// DetectGamePaksPath scans common Windows installation paths for Roco Kingdom World Paks directory.
func DetectGamePaksPath() string {
	relPaths := []string{
		`Game\洛克王国：世界(2002304)\Win64\NRC\Content\Paks`,
		`Game\洛克王国：世界(2002165)\Win64\NRC\Content\Paks`,
		`Game\rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`Program Files\rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`Program Files (x86)\rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`WeGameApps\rail_apps\洛克王国：世界(2002304)\Win64\NRC\Content\Paks`,
		`WeGameApps\rail_apps\洛克王国：世界(2002165)\game\Win64\NRC\Content\Paks`,
		`WeGameApps\rail_apps\rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`Games\rocokingdomworld\game\Win64\NRC\Content\Paks`,
		`NRC\Content\Paks`,
	}
	for _, drive := range []string{"C:", "D:", "E:", "F:", "G:"} {
		for _, rel := range relPaths {
			cand := filepath.Join(drive+`\`, rel)
			if hasPakFiles(cand) {
				return cand
			}
		}
	}
	return ""
}

// FindNrcUnpackExe locates tools/NrcUnpack.exe relative to exeDir or working directory.
func FindNrcUnpackExe(exeDir string) string {
	candidates := []string{}
	if exeDir != "" {
		candidates = append(candidates,
			filepath.Join(exeDir, "tools", "NrcUnpack.exe"),
			filepath.Join(exeDir, "NrcUnpack.exe"),
			filepath.Join(filepath.Dir(exeDir), "tools", "NrcUnpack.exe"),
		)
	}
	if wd, err := os.Getwd(); err == nil {
		candidates = append(candidates,
			filepath.Join(wd, "tools", "NrcUnpack.exe"),
			filepath.Join(filepath.Dir(wd), "tools", "NrcUnpack.exe"),
		)
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c
		}
	}
	return ""
}

func hasPakFiles(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		lower := strings.ToLower(e.Name())
		if strings.HasSuffix(lower, ".pak") || strings.HasSuffix(lower, ".utoc") {
			return true
		}
	}
	return false
}

// LocatePaksDir resolves a game root, Win64 dir, or Paks dir to the directory containing .pak/.utoc files.
func LocatePaksDir(input string) string {
	input = strings.TrimSpace(input)
	if input == "" {
		return ""
	}
	info, err := os.Stat(input)
	if err != nil {
		return ""
	}
	if !info.IsDir() {
		lower := strings.ToLower(filepath.Ext(input))
		if lower == ".pak" || lower == ".utoc" || lower == ".ucas" {
			return filepath.Dir(input)
		}
		return ""
	}
	candidates := []string{
		input,
		filepath.Join(input, "Paks"),
		filepath.Join(input, "Content", "Paks"),
		filepath.Join(input, "NRC", "Content", "Paks"),
		filepath.Join(input, "Win64", "NRC", "Content", "Paks"),
		filepath.Join(input, "game", "Win64", "NRC", "Content", "Paks"),
	}
	for _, cand := range candidates {
		if hasPakFiles(cand) {
			return cand
		}
	}
	return ""
}

// HasFlatClientJSONTables reports whether dir contains pre-decoded client JSON tables
// (such as PETBASE_CONF.json and SKILL_CONF.json).
func HasFlatClientJSONTables(dir string) bool {
	for _, name := range []string{"PETBASE_CONF.json", "SKILL_CONF.json", "LEVEL_SKILL_CONF.json"} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil || info.IsDir() {
			return false
		}
	}
	return true
}

// UnpackPaks runs tools/NrcUnpack.exe to extract NRC/Content/ScriptC/Data/Bin/ from paksDir into outDir.
func UnpackPaks(ctx context.Context, exeDir, paksDir, outDir, aesKey string) (string, error) {
	tool := FindNrcUnpackExe(exeDir)
	if tool == "" {
		return "", errors.New("未找到解包组件 tools/NrcUnpack.exe；请保留完整程序文件，或直接选择已解包的 Bin/JSON 目录")
	}
	args := []string{
		"--paks", paksDir,
		"--out", outDir,
		"--filter", "NRC/Content/ScriptC/Data/Bin/",
		"--filter", "NRC/Content/ScriptC/Data/PB/",
	}
	aesKey = strings.TrimSpace(aesKey)
	if aesKey != "" {
		args = append(args, "--aes", aesKey)
	}
	cmd := exec.CommandContext(ctx, tool, args...)
	var outBuf bytes.Buffer
	cmd.Stdout = &outBuf
	cmd.Stderr = &outBuf
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(outBuf.String())
		if msg != "" {
			if len(msg) > 600 {
				msg = msg[len(msg)-600:]
			}
			return "", fmt.Errorf("NrcUnpack 解包失败: %w (%s)", err, msg)
		}
		return "", fmt.Errorf("NrcUnpack 解包失败: %w", err)
	}
	binRoot := LocateBinRoot(outDir)
	if binRoot == "" {
		return "", errors.New("解包完成但未找到 ScriptC/Data/Bin/BinDataCompressed 目录，请确认所选目录为《洛克王国：世界》客户端 Paks 目录且 AES 密钥正确")
	}
	return binRoot, nil
}
