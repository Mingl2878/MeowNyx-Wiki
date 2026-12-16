package rocobin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"xhmwiki/internal/catalog"
)

var elementIDToZh = map[int]string{
	2:  "普通",
	3:  "草",
	4:  "火",
	5:  "水",
	6:  "光",
	8:  "地",
	9:  "冰",
	10: "龙",
	11: "电",
	12: "毒",
	13: "虫",
	14: "武",
	15: "翼",
	16: "萌",
	17: "幽",
	18: "恶",
	19: "机械",
	20: "幻",
}

var allElementsZh = []string{
	"普通", "草", "火", "水", "光", "地", "冰", "龙", "电",
	"毒", "虫", "武", "翼", "萌", "幽", "恶", "机械", "幻",
}

var bloodSkillFields = []string{
	"COMMON", "GRASS", "FIRE", "WATER", "LIGHT", "STONE",
	"ICE", "DRAGON", "ELECTRIC", "TOXIC", "INSECT", "FIGHT",
	"WING", "MOE", "GHOST", "DEMON", "MECHANIC", "PHANTOM",
}

var richTextTagRe = regexp.MustCompile(`<[^>]*>`)

func cleanClientText(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	s = richTextTagRe.ReplaceAllString(s, "")
	s = strings.NewReplacer(
		"<", "＜",
		">", "＞",
		"\"", "”",
		"'", "’",
		"`", "｀",
		"&", "＆",
	).Replace(s)
	return strings.TrimSpace(s)
}

func asInt(v any) int {
	switch x := v.(type) {
	case int:
		return x
	case int32:
		return int(x)
	case int64:
		return int(x)
	case uint32:
		return int(x)
	case uint64:
		return int(x)
	case float64:
		return int(x)
	case float32:
		return int(x)
	case json.Number:
		i, _ := x.Int64()
		return int(i)
	case string:
		i, _ := strconv.Atoi(strings.TrimSpace(x))
		return i
	default:
		return 0
	}
}

func asIntSlice(v any) []int {
	arr, ok := v.([]any)
	if !ok {
		if ints, ok := v.([]int); ok {
			return append([]int(nil), ints...)
		}
		return nil
	}
	out := make([]int, 0, len(arr))
	for _, item := range arr {
		out = append(out, asInt(item))
	}
	return out
}

func asString(v any) string {
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s)
	}
	if v == nil {
		return ""
	}
	return strings.TrimSpace(fmt.Sprint(v))
}

type clientPet struct {
	ID          int
	Name        string
	Form        string
	Legal       int
	Stage       int
	Types       []int
	Handbook    int
	Feature     int
	LevelSkills int
	Chains      []int
	Next        []int
	Previous    int
	Bosses      []int
	Available   string
	HP          int
	Attack      int
	Magic       int
	Defense     int
	Resistance  int
	Speed       int
}

type clientSkill struct {
	ID          int
	Name        string
	Description string
	Energy      int
	Power       int
	Category    string // 物攻, 魔攻, 状态, 防御
	ElementZh   string
	Priority    int
	RawCategory int
	RawDamType  int
}

type clientLevelSkill struct {
	ID         int
	Defaults   []int
	Blood      []int
	Machines   []int
	Legend     int
	ExtraGroup int
}

// ClientTables holds decoded client configuration rows from either RocoBin (.bytes) or JSON files.
type ClientTables struct {
	Pets        map[int]clientPet
	Skills      map[int]clientSkill
	RawSkills   map[int]map[string]any
	LevelSkills map[int]clientLevelSkill
	ExtraSkills map[int][]int
	Handbooks   map[int]map[int]bool
	Evolutions  map[int][]int
	Talents     map[int][2]string // id -> [name, desc]
	SourceLabel string
}

// LoadSourceBytes resolves localPath (Pak directory, unpacked Bin directory, flat JSON table directory,
// or d.json file) and builds a canonical officialdex-compatible JSON payload.
func LoadSourceBytes(ctx context.Context, exeDir, cacheDir, localPath, aesKey string, current *catalog.Catalog, onPhase func(string)) ([]byte, string, error) {
	localPath = strings.TrimSpace(localPath)
	if localPath == "" {
		detected := DetectGamePaksPath()
		if detected == "" {
			return nil, "", errors.New("未指定本地游戏 Pak 或数据目录，且未在常见安装路径检测到《洛克王国：世界》客户端")
		}
		localPath = detected
	}
	info, err := os.Stat(localPath)
	if err != nil {
		return nil, "", fmt.Errorf("无法访问所选本地路径 %q: %w", localPath, err)
	}

	// Case 1: Single JSON file (already d.json format)
	if !info.IsDir() && strings.EqualFold(filepath.Ext(localPath), ".json") {
		if onPhase != nil {
			onPhase("正在读取本地图鉴 JSON 文件")
		}
		b, err := os.ReadFile(localPath)
		if err != nil {
			return nil, "", err
		}
		return b, "local-json:" + filepath.Base(localPath), nil
	}

	// Case 2: Unpacked Bin directory containing BinDataCompressed
	if binRoot := LocateBinRoot(localPath); binRoot != "" {
		if onPhase != nil {
			onPhase("正在解码本地 BinDataCompressed 配置表")
		}
		tables, err := LoadFromBinRoot(binRoot)
		if err != nil {
			return nil, "", err
		}
		payload, err := BuildOfficialPayload(tables, current)
		return payload, "local-bin:" + binRoot, err
	}

	// Case 3: Flat JSON table directory (e.g., PETBASE_CONF.json + SKILL_CONF.json)
	if info.IsDir() && HasFlatClientJSONTables(localPath) {
		if onPhase != nil {
			onPhase("正在读取本地客户端 JSON 配置表目录")
		}
		tables, err := LoadFromFlatJSONDir(localPath)
		if err != nil {
			return nil, "", err
		}
		payload, err := BuildOfficialPayload(tables, current)
		return payload, "local-tables:" + localPath, err
	}

	// Case 4: Game Paks directory or .pak/.utoc file -> run NrcUnpack.exe
	paksDir := LocatePaksDir(localPath)
	if paksDir == "" {
		return nil, "", fmt.Errorf("所选路径 %q 既不是游戏 Paks 目录，也不是包含 BinDataCompressed 或 PETBASE_CONF.json 的解包目录", localPath)
	}
	if onPhase != nil {
		onPhase("正在使用 NrcUnpack 从游戏 Pak 解包配置表")
	}
	unpackOut := filepath.Join(cacheDir, "nrc-unpack-cache")
	binRoot, err := UnpackPaks(ctx, exeDir, paksDir, unpackOut, aesKey)
	if err != nil {
		return nil, "", err
	}
	if onPhase != nil {
		onPhase("正在解码解包后的 RocoBinData 二进制配置表")
	}
	tables, err := LoadFromBinRoot(binRoot)
	if err != nil {
		return nil, "", err
	}
	payload, err := BuildOfficialPayload(tables, current)
	return payload, "local-paks:" + paksDir, err
}

// LoadFromBinRoot decodes client tables from an unpacked Bin directory.
func LoadFromBinRoot(binRoot string) (*ClientTables, error) {
	load := func(name string) (map[string]map[string]any, error) {
		return DecodeBinTable(binRoot, name, "dev_CN")
	}
	petRows, err := load("PETBASE_CONF")
	if err != nil || len(petRows) == 0 {
		return nil, fmt.Errorf("无法解码 PETBASE_CONF: %w", err)
	}
	skillRows, err := load("SKILL_CONF")
	if err != nil || len(skillRows) == 0 {
		return nil, fmt.Errorf("无法解码 SKILL_CONF: %w", err)
	}
	levelRows, err := load("LEVEL_SKILL_CONF")
	if err != nil || len(levelRows) == 0 {
		return nil, fmt.Errorf("无法解码 LEVEL_SKILL_CONF: %w", err)
	}
	extraRows, _ := load("LEVEL_SKILL_EXTRA_CONF")
	handbookRows, _ := load("PET_HANDBOOK")
	evoRows, _ := load("PET_EVOLUTION_CONF")
	talentRows, _ := load("PET_TALENT_CONF")
	return parseRawClientTables(petRows, skillRows, levelRows, extraRows, handbookRows, evoRows, talentRows, binRoot)
}

// LoadFromFlatJSONDir loads client tables from a directory of JSON files (PETBASE_CONF.json, etc.).
func LoadFromFlatJSONDir(dir string) (*ClientTables, error) {
	load := func(name string) (map[string]map[string]any, error) {
		p := filepath.Join(dir, name+".json")
		raw, err := os.ReadFile(p)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return nil, nil
			}
			return nil, err
		}
		return parseRowsJSON(raw)
	}
	petRows, err := load("PETBASE_CONF")
	if err != nil || len(petRows) == 0 {
		return nil, fmt.Errorf("读取 PETBASE_CONF.json 失败: %w", err)
	}
	skillRows, err := load("SKILL_CONF")
	if err != nil || len(skillRows) == 0 {
		return nil, fmt.Errorf("读取 SKILL_CONF.json 失败: %w", err)
	}
	levelRows, err := load("LEVEL_SKILL_CONF")
	if err != nil || len(levelRows) == 0 {
		return nil, fmt.Errorf("读取 LEVEL_SKILL_CONF.json 失败: %w", err)
	}
	extraRows, _ := load("LEVEL_SKILL_EXTRA_CONF")
	handbookRows, _ := load("PET_HANDBOOK")
	evoRows, _ := load("PET_EVOLUTION_CONF")
	talentRows, _ := load("PET_TALENT_CONF")
	return parseRawClientTables(petRows, skillRows, levelRows, extraRows, handbookRows, evoRows, talentRows, dir)
}

func parseRawClientTables(
	petRows, skillRows, levelRows, extraRows, handbookRows, evoRows, talentRows map[string]map[string]any,
	sourceLabel string,
) (*ClientTables, error) {
	t := &ClientTables{
		Pets:        make(map[int]clientPet, len(petRows)),
		Skills:      make(map[int]clientSkill, len(skillRows)),
		RawSkills:   make(map[int]map[string]any, len(skillRows)),
		LevelSkills: make(map[int]clientLevelSkill, len(levelRows)),
		ExtraSkills: make(map[int][]int),
		Handbooks:   make(map[int]map[int]bool),
		Evolutions:  make(map[int][]int),
		Talents:     make(map[int][2]string),
		SourceLabel: sourceLabel,
	}

	for k, r := range petRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		if id <= 0 {
			continue
		}
		p := clientPet{
			ID:          id,
			Name:        cleanClientText(asString(r["name"])),
			Form:        cleanClientText(asString(r["form"])),
			Legal:       asInt(r["legal_petbase"]),
			Stage:       asInt(r["stage"]),
			Types:       asIntSlice(r["unit_type"]),
			Handbook:    asInt(r["pictorial_book_id"]),
			Feature:     asInt(r["pet_feature"]),
			LevelSkills: asInt(r["level_skill_conf_id"]),
			Chains:      asIntSlice(r["pet_evolution_id"]),
			Next:        asIntSlice(r["evolution_pet_id"]),
			Previous:    asInt(r["degenerate_pet_id"]),
			Bosses:      asIntSlice(r["bosspetbase_id_arry"]),
			Available:   asString(r["available_time"]),
			HP:          asInt(r["hp_max_race"]),
			Attack:      asInt(r["phy_attack_race"]),
			Magic:       asInt(r["spe_attack_race"]),
			Defense:     asInt(r["phy_defence_race"]),
			Resistance:  asInt(r["spe_defence_race"]),
			Speed:       asInt(r["speed_race"]),
		}
		t.Pets[id] = p
	}

	for k, r := range skillRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		if id <= 0 {
			continue
		}
		t.RawSkills[id] = r
		name := cleanClientText(asString(r["name"]))
		desc := cleanClientText(asString(r["desc"]))
		st := asInt(r["Skill_Type"])
		dt := asInt(r["damage_type"])
		cat := ""
		if st == 1 && dt == 2 {
			cat = "物攻"
		} else if st == 1 && dt == 3 {
			cat = "魔攻"
		} else if st == 2 && dt == 1 {
			cat = "状态"
		} else if st == 3 && dt == 1 {
			cat = "防御"
		}
		elemZh := elementIDToZh[asInt(r["skill_dam_type"])]
		energies := asIntSlice(r["energy_cost"])
		energy := 0
		if len(energies) > 0 {
			energy = energies[0]
		}
		powers := asIntSlice(r["dam_para"])
		power := 0
		if len(powers) > 0 {
			power = powers[0]
		}
		t.Skills[id] = clientSkill{
			ID:          id,
			Name:        name,
			Description: desc,
			Energy:      energy,
			Power:       power,
			Category:    cat,
			ElementZh:   elemZh,
			Priority:    asInt(r["priority"]),
			RawCategory: st,
			RawDamType:  dt,
		}
	}

	for k, r := range extraRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		grp := asInt(r["petbase_id"])
		sk := asInt(r["machine_skill_id"])
		if grp > 0 && sk > 0 {
			t.ExtraSkills[grp] = append(t.ExtraSkills[grp], sk)
		}
	}

	for k, r := range levelRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		if id <= 0 {
			continue
		}
		ls := clientLevelSkill{
			ID:         id,
			Legend:     asInt(r["legendary_skill"]),
			ExtraGroup: asInt(r["extra_machine_skill_group_id"]),
		}
		if lvArr, ok := r["level"].([]any); ok {
			for _, item := range lvArr {
				if m, ok := item.(map[string]any); ok {
					if sid := asInt(m["param"]); sid > 0 {
						ls.Defaults = append(ls.Defaults, sid)
					}
				}
			}
		}
		for _, bf := range bloodSkillFields {
			if sid := asInt(r["blood_skill_"+bf]); sid > 0 {
				ls.Blood = append(ls.Blood, sid)
			}
		}
		if mArr, ok := r["machine_skill_group"].([]any); ok {
			for _, item := range mArr {
				if m, ok := item.(map[string]any); ok {
					if sid := asInt(m["machine_skill_id"]); sid > 0 {
						ls.Machines = append(ls.Machines, sid)
					}
				}
			}
		}
		t.LevelSkills[id] = ls
	}

	for k, r := range handbookRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		if id <= 0 {
			continue
		}
		if t.Handbooks[id] == nil {
			t.Handbooks[id] = make(map[int]bool)
		}
		if grpArr, ok := r["include_petbase_id"].([]any); ok {
			for _, g := range grpArr {
				if gm, ok := g.(map[string]any); ok {
					for _, pid := range asIntSlice(gm["petbase_id"]) {
						if pid > 0 {
							t.Handbooks[id][pid] = true
						}
					}
				}
			}
		}
	}

	for k, r := range evoRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		if id <= 0 {
			continue
		}
		var chain []int
		if cArr, ok := r["evolution_chain"].([]any); ok {
			for _, item := range cArr {
				if cm, ok := item.(map[string]any); ok {
					if pid := asInt(cm["petbase_id"]); pid > 0 {
						chain = append(chain, pid)
					}
				}
			}
		}
		if len(chain) > 0 {
			t.Evolutions[id] = chain
		}
	}

	for k, r := range talentRows {
		id := asInt(r["id"])
		if id <= 0 {
			id = asInt(k)
		}
		name := cleanClientText(asString(r["name"]))
		desc := cleanClientText(asString(r["desc"]))
		if id > 0 && name != "" {
			t.Talents[id] = [2]string{name, desc}
		}
	}

	return t, nil
}
