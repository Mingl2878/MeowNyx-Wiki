package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

var (
	modComdlg32          = syscall.NewLazyDLL("comdlg32.dll")
	procGetSaveFileNameW = modComdlg32.NewProc("GetSaveFileNameW")
)

const (
	ofnOverwritePrompt = 0x00000002
	ofnNoChangeDir     = 0x00000008
	ofnPathMustExist   = 0x00000800
	ofnExplorer        = 0x00080000
)

type openFileNameW struct {
	lStructSize       uint32
	hwndOwner         uintptr
	hInstance         uintptr
	lpstrFilter       *uint16
	lpstrCustomFilter *uint16
	nMaxCustFilter    uint32
	nFilterIndex      uint32
	lpstrFile         *uint16
	nMaxFile          uint32
	lpstrFileTitle    *uint16
	nMaxFileTitle     uint32
	lpstrInitialDir   *uint16
	lpstrTitle        *uint16
	flags             uint32
	nFileOffset       uint16
	nFileExtension    uint16
	lpstrDefExt       *uint16
	lCustData         uintptr
	lpfnHook          uintptr
	lpTemplateName    *uint16
	pvReserved        uintptr
	dwReserved        uint32
	flagsEx           uint32
}

func showSavePNGDialog(defaultName string) (string, bool) {
	if defaultName == "" {
		defaultName = "小黑猫Wiki_阵容.png"
	}
	if !strings.HasSuffix(strings.ToLower(defaultName), ".png") {
		defaultName += ".png"
	}

	buf := make([]uint16, 1024)
	nameUTF16 := utf16.Encode([]rune(defaultName))
	copy(buf, nameUTF16)

	filterUTF16 := utf16.Encode([]rune("PNG 图片 (*.png)\x00*.png\x00所有文件 (*.*)\x00*.*\x00\x00"))
	titleUTF16, _ := syscall.UTF16FromString("选择保存阵容图片的位置")
	defExtUTF16, _ := syscall.UTF16FromString("png")

	var ofn openFileNameW
	ofn.lStructSize = uint32(unsafe.Sizeof(ofn))
	ofn.hwndOwner = mainHwnd
	ofn.lpstrFilter = &filterUTF16[0]
	ofn.nFilterIndex = 1
	ofn.lpstrFile = &buf[0]
	ofn.nMaxFile = uint32(len(buf))
	ofn.lpstrTitle = &titleUTF16[0]
	ofn.lpstrDefExt = &defExtUTF16[0]
	ofn.flags = ofnOverwritePrompt | ofnPathMustExist | ofnNoChangeDir | ofnExplorer

	ret, _, _ := procGetSaveFileNameW.Call(uintptr(unsafe.Pointer(&ofn)))
	if ret == 0 {
		return "", false
	}
	chosen := syscall.UTF16ToString(buf)
	if chosen == "" {
		return "", false
	}
	if filepath.Ext(chosen) == "" {
		chosen += ".png"
	}
	return chosen, true
}

func handleSaveImage(w http.ResponseWriter, r *http.Request) {
	if !guardUserConfigRequest(w, r) {
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		configError(w, http.StatusMethodNotAllowed, errors.New("method not allowed"))
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 25<<20)
	body, err := io.ReadAll(r.Body)
	if err != nil {
		configError(w, http.StatusBadRequest, errors.New("读取图片数据失败"))
		return
	}
	var req struct {
		FileName string `json:"file_name"`
		DataURL  string `json:"data_url"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		configError(w, http.StatusBadRequest, errors.New("无效的请求格式"))
		return
	}
	b64 := req.DataURL
	if idx := strings.Index(b64, ","); idx >= 0 {
		b64 = b64[idx+1:]
	}
	pngBytes, err := base64.StdEncoding.DecodeString(strings.TrimSpace(b64))
	if err != nil || len(pngBytes) == 0 {
		configError(w, http.StatusBadRequest, errors.New("无效的 PNG 图片数据"))
		return
	}
	chosenPath, ok := showSavePNGDialog(filepath.Base(req.FileName))
	if !ok {
		writeJSON(w, 200, []byte(`{"ok":true,"cancelled":true}`))
		return
	}
	if err := os.WriteFile(chosenPath, pngBytes, 0644); err != nil {
		configError(w, http.StatusInternalServerError, err)
		return
	}
	out, _ := json.Marshal(map[string]any{
		"ok":         true,
		"cancelled":  false,
		"saved_path": chosenPath,
	})
	writeJSON(w, 200, out)
}
