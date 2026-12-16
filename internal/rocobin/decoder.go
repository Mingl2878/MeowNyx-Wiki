// Package rocobin implements native Go decoding for Roco Kingdom World client
// RocoBinData tables (.bytes + .non schema + BinLocalize) and local Pak extraction,
// adapted from JieLeo/RocoTactics (MIT License, Copyright (c) 2026 Leo331).
package rocobin

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
)

const (
	// Magic is the 4-byte little-endian header of RocoBinData files ("RocoBinData").
	Magic uint32 = 0x53DF17BE

	// Attribution credits the upstream open-source implementation.
	Attribution = "JieLeo/RocoTactics (https://github.com/JieLeo/RocoTactics, MIT License)"
)

var footerSizes = map[string]int{
	"BinDataCompressed": 68,
	"BinData":           56,
	"BinLocalize":       28,
}

// PropertySchema describes a single column in a BinConf/*.non JSON schema.
type PropertySchema struct {
	Name         string        `json:"Name"`
	Type         string        `json:"Type"`
	Size         int           `json:"Size"`
	DynamicArray bool          `json:"DynamicArray"`
	ArrayDim     *int          `json:"ArrayDim"`
	Struct       *StructSchema `json:"Struct"`
}

// StructSchema describes a table or nested struct in a BinConf/*.non JSON schema.
type StructSchema struct {
	UniqueKey  string           `json:"UniqueKey"`
	Properties []PropertySchema `json:"Properties"`
}

type tableEntry struct {
	unknown uint32
	length  int32
	offset  int64
}

type binFooter struct {
	dataSectionOffset          int64
	dataSectionLength          int64
	entriesCount               int32
	structSize                 int64
	dataTableOffset            int64
	dataTableEntriesCount      int32
	constantsTableOffset       int64
	constantsTableEntriesCount int32
	constantsSectionOffset     int64
	constantsSectionLength     int64
}

type binReader struct {
	buf []byte
	pos int
}

func (r *binReader) seek(p int64) error {
	if p < 0 || int(p) > len(r.buf) {
		return fmt.Errorf("rocobin seek out of bounds: %d (len %d)", p, len(r.buf))
	}
	r.pos = int(p)
	return nil
}

func (r *binReader) bytes(n int) ([]byte, error) {
	if n < 0 || r.pos+n > len(r.buf) {
		return nil, fmt.Errorf("rocobin read out of bounds at %d+%d (len %d)", r.pos, n, len(r.buf))
	}
	out := r.buf[r.pos : r.pos+n]
	r.pos += n
	return out, nil
}

func (r *binReader) byte() (byte, error) {
	b, err := r.bytes(1)
	if err != nil {
		return 0, err
	}
	return b[0], nil
}

func (r *binReader) u32() (uint32, error) {
	b, err := r.bytes(4)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint32(b), nil
}

func (r *binReader) i32() (int32, error) {
	u, err := r.u32()
	return int32(u), err
}

func (r *binReader) u64() (uint64, error) {
	b, err := r.bytes(8)
	if err != nil {
		return 0, err
	}
	return binary.LittleEndian.Uint64(b), nil
}

func (r *binReader) i64() (int64, error) {
	u, err := r.u64()
	return int64(u), err
}

func (r *binReader) f32() (float64, error) {
	u, err := r.u32()
	if err != nil {
		return 0, err
	}
	f := float64(math.Float32frombits(u))
	return math.Round(f*1e6) / 1e6, nil
}

// IsRocoBin reports whether data starts with the RocoBinData magic header.
func IsRocoBin(data []byte) bool {
	return len(data) >= 4 && binary.LittleEndian.Uint32(data[:4]) == Magic
}

// IsRocoBinFile reports whether path exists and starts with the RocoBinData magic header.
func IsRocoBinFile(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	var head [4]byte
	n, err := f.Read(head[:])
	return err == nil && n == 4 && binary.LittleEndian.Uint32(head[:]) == Magic
}

// RocoBin holds a decoded RocoBinData table or localization string table.
type RocoBin struct {
	Rows       map[string]map[string]any
	LocStrings map[int32]string
	r          *binReader
	constTable []tableEntry
}

// DecodeRocoBin parses raw RocoBinData bytes according to fileType ("BinDataCompressed",
// "BinData", or "BinLocalize").
func DecodeRocoBin(data []byte, schema *StructSchema, fileType string, loc *RocoBin) (*RocoBin, error) {
	footerLen, ok := footerSizes[fileType]
	if !ok {
		return nil, fmt.Errorf("未知的 RocoBin 文件类型: %s", fileType)
	}
	if len(data) < 4+footerLen {
		return nil, errors.New("RocoBin 数据长度不足")
	}
	r := &binReader{buf: data}
	magic, err := r.u32()
	if err != nil || magic != Magic {
		return nil, fmt.Errorf("非法 RocoBin 魔数: 0x%X", magic)
	}
	if err := r.seek(int64(len(data) - footerLen)); err != nil {
		return nil, err
	}
	f, err := readFooter(r, fileType)
	if err != nil {
		return nil, err
	}

	var dataTable []tableEntry
	if f.dataTableOffset > 0 && f.dataTableEntriesCount > 0 {
		if err := r.seek(f.dataTableOffset); err != nil {
			return nil, err
		}
		dataTable = make([]tableEntry, f.dataTableEntriesCount)
		for i := int32(0); i < f.dataTableEntriesCount; i++ {
			u, e1 := r.u32()
			l, e2 := r.i32()
			o, e3 := r.i64()
			if e1 != nil || e2 != nil || e3 != nil {
				return nil, errors.New("读取 RocoBin 数据索引表失败")
			}
			dataTable[i] = tableEntry{u, l, o}
		}
	}

	var constTable []tableEntry
	if f.constantsTableEntriesCount > 0 {
		if err := r.seek(f.constantsTableOffset); err != nil {
			return nil, err
		}
		constTable = make([]tableEntry, f.constantsTableEntriesCount)
		for i := int32(0); i < f.constantsTableEntriesCount; i++ {
			u, e1 := r.u32()
			l, e2 := r.i32()
			o, e3 := r.i64()
			if e1 != nil || e2 != nil || e3 != nil {
				return nil, errors.New("读取 RocoBin 常量索引表失败")
			}
			constTable[i] = tableEntry{u, l, o}
		}
	}

	rb := &RocoBin{
		Rows:       make(map[string]map[string]any),
		LocStrings: make(map[int32]string),
		r:          r,
		constTable: constTable,
	}

	if fileType == "BinLocalize" {
		for i := int32(0); i < f.constantsTableEntriesCount; i++ {
			entry := constTable[i]
			if entry.length <= 0 {
				continue
			}
			if err := r.seek(entry.offset); err != nil {
				return nil, err
			}
			rawStr, err := r.bytes(int(entry.length))
			if err != nil {
				return nil, err
			}
			rb.LocStrings[i+1] = string(rawStr)
		}
		return rb, nil
	}

	if len(dataTable) == 0 || schema == nil {
		return rb, nil
	}

	if err := r.seek(f.dataSectionOffset); err != nil {
		return nil, err
	}
	uniqueKey := schema.UniqueKey
	if uniqueKey == "" {
		uniqueKey = "id"
	}
	limit := int(f.entriesCount)
	if limit > len(dataTable) {
		limit = len(dataTable)
	}
	for i := 0; i < limit; i++ {
		entry := dataTable[i]
		if entry.length <= 0 {
			continue
		}
		if int64(r.pos) != entry.offset {
			if err := r.seek(entry.offset); err != nil {
				return nil, err
			}
		}
		row, err := rb.readStruct(schema, loc)
		if err != nil {
			return nil, fmt.Errorf("解析第 %d 行失败: %w", i, err)
		}
		keyVal, ok := row[uniqueKey]
		keyStr := fmt.Sprintf("Unknown_%d", i)
		if ok && keyVal != nil {
			keyStr = fmt.Sprint(keyVal)
		}
		rb.Rows[keyStr] = row
	}
	return rb, nil
}

func readFooter(r *binReader, fileType string) (binFooter, error) {
	var f binFooter
	var err error
	readI64 := func(dst *int64) {
		if err == nil {
			*dst, err = r.i64()
		}
	}
	readI32 := func(dst *int32) {
		if err == nil {
			*dst, err = r.i32()
		}
	}
	switch fileType {
	case "BinDataCompressed":
		readI64(&f.dataSectionOffset)
		readI64(&f.dataSectionLength)
		readI32(&f.entriesCount)
		readI64(&f.structSize)
		readI64(&f.dataTableOffset)
		readI32(&f.dataTableEntriesCount)
		readI64(&f.constantsTableOffset)
		readI32(&f.constantsTableEntriesCount)
		readI64(&f.constantsSectionOffset)
		readI64(&f.constantsSectionLength)
	case "BinData":
		readI64(&f.dataSectionOffset)
		readI64(&f.dataSectionLength)
		readI32(&f.entriesCount)
		readI64(&f.structSize)
		readI64(&f.constantsTableOffset)
		readI32(&f.constantsTableEntriesCount)
		readI64(&f.constantsSectionOffset)
		readI64(&f.constantsSectionLength)
	case "BinLocalize":
		readI64(&f.constantsTableOffset)
		readI32(&f.constantsTableEntriesCount)
		readI64(&f.constantsSectionOffset)
		readI64(&f.constantsSectionLength)
	}
	return f, err
}

func (rb *RocoBin) readString() (string, error) {
	idx, err := rb.r.u32()
	if err != nil {
		return "", err
	}
	if idx == 0 {
		return "", nil
	}
	if int(idx-1) >= len(rb.constTable) {
		return "", fmt.Errorf("常量表字符串索引越界: %d", idx)
	}
	entry := rb.constTable[idx-1]
	saved := rb.r.pos
	if err := rb.r.seek(entry.offset); err != nil {
		return "", err
	}
	raw, err := rb.r.bytes(int(entry.length))
	rb.r.pos = saved
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func (rb *RocoBin) readArray(prop PropertySchema, loc *RocoBin, isDynamic bool) ([]any, error) {
	idx, err := rb.r.i32()
	if err != nil {
		return nil, err
	}
	if idx <= 0 {
		return []any{}, nil
	}
	if int(idx-1) >= len(rb.constTable) {
		return nil, fmt.Errorf("常量表数组索引越界: %d", idx)
	}
	entry := rb.constTable[idx-1]
	saved := rb.r.pos
	if err := rb.r.seek(entry.offset); err != nil {
		return nil, err
	}
	elemSize := 4
	if isDynamic && prop.Size > 0 {
		elemSize = prop.Size
	}
	count := 0
	if elemSize > 0 && entry.length > 0 {
		count = int(entry.length) / elemSize
	}
	out := make([]any, 0, count)
	for i := 0; i < count; i++ {
		val, err := rb.readProperty(prop, loc)
		if err != nil {
			rb.r.pos = saved
			return nil, err
		}
		out = append(out, val)
	}
	rb.r.pos = saved
	return out, nil
}

func (rb *RocoBin) readProperty(prop PropertySchema, loc *RocoBin) (any, error) {
	switch prop.Type {
	case "EUint32":
		v, err := rb.r.u32()
		return int64(v), err
	case "EInt32":
		v, err := rb.r.i32()
		return int64(v), err
	case "EInt64":
		return rb.r.i64()
	case "EUint64":
		v, err := rb.r.u64()
		return int64(v), err
	case "EFloat":
		return rb.r.f32()
	case "EBool":
		b, err := rb.r.byte()
		return b != 0, err
	case "EString":
		return rb.readString()
	case "EStruct":
		if prop.Struct == nil {
			return nil, fmt.Errorf("字段 %s 缺少 Struct 定义", prop.Name)
		}
		return rb.readNested(prop.Struct, loc)
	case "ELocalizedString":
		idx, err := rb.r.i32()
		if err != nil {
			return nil, err
		}
		if loc != nil {
			return loc.LocStrings[idx], nil
		}
		return int64(idx), nil
	default:
		return nil, fmt.Errorf("未知 RocoBin 字段类型: %s", prop.Type)
	}
}

func (rb *RocoBin) readStruct(schema *StructSchema, loc *RocoBin) (map[string]any, error) {
	props := schema.Properties
	flagBytesLen := (len(props) + 7) / 8
	flags, err := rb.r.bytes(flagBytesLen)
	if err != nil {
		return nil, err
	}
	row := make(map[string]any, len(props))
	for j, prop := range props {
		if (flags[j/8] & (1 << (7 - (j % 8)))) == 0 {
			continue
		}
		if prop.DynamicArray || prop.ArrayDim != nil {
			arr, err := rb.readArray(prop, loc, prop.DynamicArray)
			if err != nil {
				return nil, err
			}
			row[prop.Name] = arr
		} else {
			val, err := rb.readProperty(prop, loc)
			if err != nil {
				return nil, err
			}
			row[prop.Name] = val
		}
	}
	return row, nil
}

func (rb *RocoBin) readNested(schema *StructSchema, loc *RocoBin) (map[string]any, error) {
	idx, err := rb.r.i32()
	if err != nil {
		return nil, err
	}
	if idx <= 0 || int(idx-1) >= len(rb.constTable) {
		return map[string]any{}, nil
	}
	entry := rb.constTable[idx-1]
	saved := rb.r.pos
	if err := rb.r.seek(entry.offset); err != nil {
		return nil, err
	}
	row, err := rb.readStruct(schema, loc)
	rb.r.pos = saved
	return row, err
}

// LocateBinRoot resolves a directory containing BinDataCompressed from an unpack root or Bin folder.
func LocateBinRoot(root string) string {
	root = strings.TrimSpace(root)
	if root == "" {
		return ""
	}
	candidates := []string{
		root,
		filepath.Join(root, "Bin"),
		filepath.Join(root, "ScriptC", "Data", "Bin"),
		filepath.Join(root, "NRC", "Content", "ScriptC", "Data", "Bin"),
		filepath.Join(root, "Content", "ScriptC", "Data", "Bin"),
	}
	for _, cand := range candidates {
		if info, err := os.Stat(filepath.Join(cand, "BinDataCompressed")); err == nil && info.IsDir() {
			return cand
		}
	}
	if strings.EqualFold(filepath.Base(root), "BinDataCompressed") {
		if info, err := os.Stat(root); err == nil && info.IsDir() {
			return filepath.Dir(root)
		}
	}
	return ""
}

// DecodeBinTable loads a pre-decoded JSON table or decodes .bytes + .non + BinLocalize in memory.
func DecodeBinTable(binRoot, tableName, locale string) (map[string]map[string]any, error) {
	if locale == "" {
		locale = "dev_CN"
	}
	name := strings.TrimSuffix(strings.TrimSuffix(tableName, ".json"), ".bytes")
	compDir := filepath.Join(binRoot, "BinDataCompressed")
	bytesPath := filepath.Join(compDir, name+".bytes")
	jsonPath := filepath.Join(compDir, name+".json")
	schemaPath := filepath.Join(binRoot, "BinConf", name+".non")
	locPath := filepath.Join(binRoot, "BinLocalize", locale, name+".bytes")

	if jInfo, err := os.Stat(jsonPath); err == nil && !jInfo.IsDir() {
		fresh := true
		for _, dep := range []string{bytesPath, schemaPath, locPath} {
			if dInfo, err := os.Stat(dep); err == nil && dInfo.ModTime().After(jInfo.ModTime()) {
				fresh = false
				break
			}
		}
		if fresh {
			raw, err := os.ReadFile(jsonPath)
			if err == nil {
				return parseRowsJSON(raw)
			}
		}
	}

	if _, err := os.Stat(bytesPath); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	schemaBytes, err := os.ReadFile(schemaPath)
	if err != nil {
		return nil, fmt.Errorf("缺少表结构定义文件 %s: %w", schemaPath, err)
	}
	var schema StructSchema
	if err := json.Unmarshal(schemaBytes, &schema); err != nil {
		return nil, fmt.Errorf("解析表结构 %s 失败: %w", schemaPath, err)
	}
	var loc *RocoBin
	if IsRocoBinFile(locPath) {
		locBytes, err := os.ReadFile(locPath)
		if err == nil {
			loc, _ = DecodeRocoBin(locBytes, nil, "BinLocalize", nil)
		}
	}
	dataBytes, err := os.ReadFile(bytesPath)
	if err != nil {
		return nil, err
	}
	rb, err := DecodeRocoBin(dataBytes, &schema, "BinDataCompressed", loc)
	if err != nil {
		return nil, fmt.Errorf("解码二进制表 %s 失败: %w", name, err)
	}
	return rb.Rows, nil
}

func parseRowsJSON(raw []byte) (map[string]map[string]any, error) {
	var top map[string]any
	if err := json.Unmarshal(raw, &top); err == nil {
		if rowsRaw, ok := top["RocoDataRows"]; ok {
			if rowsMap, ok := rowsRaw.(map[string]any); ok {
				out := make(map[string]map[string]any, len(rowsMap))
				for k, v := range rowsMap {
					if m, ok := v.(map[string]any); ok {
						out[k] = m
					}
				}
				return out, nil
			}
		}
		out := make(map[string]map[string]any, len(top))
		for k, v := range top {
			if m, ok := v.(map[string]any); ok {
				out[k] = m
			}
		}
		if len(out) > 0 {
			return out, nil
		}
	}
	var arr []map[string]any
	if err := json.Unmarshal(raw, &arr); err == nil {
		out := make(map[string]map[string]any, len(arr))
		for i, m := range arr {
			key := fmt.Sprintf("Row_%d", i)
			if id, ok := m["id"]; ok && id != nil {
				key = fmt.Sprint(id)
			}
			out[key] = m
		}
		return out, nil
	}
	return nil, errors.New("无法识别的 JSON 表格式")
}
