package rocobin

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"xhmwiki/internal/catalog"
	"xhmwiki/internal/officialdex"
)

func buildTestBinLocalize(strings []string) []byte {
	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.LittleEndian, Magic)
	type entry struct {
		length int32
		offset int64
	}
	entries := make([]entry, len(strings))
	constSecOffset := int64(buf.Len())
	for i, s := range strings {
		raw := []byte(s)
		entries[i] = entry{length: int32(len(raw)), offset: int64(buf.Len())}
		buf.Write(raw)
	}
	constSecLen := int64(buf.Len()) - constSecOffset
	constTableOffset := int64(buf.Len())
	for _, e := range entries {
		_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
		_ = binary.Write(&buf, binary.LittleEndian, e.length)
		_ = binary.Write(&buf, binary.LittleEndian, e.offset)
	}
	// Footer (28B): constants_table_offset(8), constants_table_entries_count(4), constants_section_offset(8), constants_section_length(8)
	_ = binary.Write(&buf, binary.LittleEndian, constTableOffset)
	_ = binary.Write(&buf, binary.LittleEndian, int32(len(entries)))
	_ = binary.Write(&buf, binary.LittleEndian, constSecOffset)
	_ = binary.Write(&buf, binary.LittleEndian, constSecLen)
	return buf.Bytes()
}

func TestDecodeBinLocalizeAndCompressed(t *testing.T) {
	locBytes := buildTestBinLocalize([]string{"火花", "向对手喷射火花造成火系伤害。"})
	if !IsRocoBin(locBytes) {
		t.Fatal("expected IsRocoBin true")
	}
	loc, err := DecodeRocoBin(locBytes, nil, "BinLocalize", nil)
	if err != nil {
		t.Fatalf("DecodeRocoBin BinLocalize: %v", err)
	}
	if loc.LocStrings[1] != "火花" || loc.LocStrings[2] != "向对手喷射火花造成火系伤害。" {
		t.Fatalf("unexpected loc strings: %+v", loc.LocStrings)
	}

	// Build a minimal BinDataCompressed table with 1 row: id=101, name=loc(1), desc=loc(2), tags=[4, 5]
	schema := &StructSchema{
		UniqueKey: "id",
		Properties: []PropertySchema{
			{Name: "id", Type: "EInt32", Size: 4},
			{Name: "name", Type: "ELocalizedString", Size: 4},
			{Name: "desc", Type: "ELocalizedString", Size: 4},
			{Name: "tags", Type: "EInt32", Size: 4, DynamicArray: true},
		},
	}

	var buf bytes.Buffer
	_ = binary.Write(&buf, binary.LittleEndian, Magic)
	// Constant 1: array [4, 5]
	constSecOffset := int64(buf.Len())
	arrOffset := int64(buf.Len())
	_ = binary.Write(&buf, binary.LittleEndian, int32(4))
	_ = binary.Write(&buf, binary.LittleEndian, int32(5))
	arrLen := int32(8)
	constSecLen := int64(buf.Len()) - constSecOffset

	// Data section: 1 row
	dataSecOffset := int64(buf.Len())
	rowOffset := int64(buf.Len())
	buf.WriteByte(0xF0) // 4 properties all present: bits 7,6,5,4 = 1
	_ = binary.Write(&buf, binary.LittleEndian, int32(101))
	_ = binary.Write(&buf, binary.LittleEndian, int32(1))
	_ = binary.Write(&buf, binary.LittleEndian, int32(2))
	_ = binary.Write(&buf, binary.LittleEndian, int32(1)) // const index 1
	rowLen := int32(int64(buf.Len()) - rowOffset)
	dataSecLen := rowLen

	// Data table
	dataTableOffset := int64(buf.Len())
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
	_ = binary.Write(&buf, binary.LittleEndian, rowLen)
	_ = binary.Write(&buf, binary.LittleEndian, rowOffset)

	// Constants table
	constTableOffset := int64(buf.Len())
	_ = binary.Write(&buf, binary.LittleEndian, uint32(0))
	_ = binary.Write(&buf, binary.LittleEndian, arrLen)
	_ = binary.Write(&buf, binary.LittleEndian, arrOffset)

	// Footer (68B)
	_ = binary.Write(&buf, binary.LittleEndian, dataSecOffset)
	_ = binary.Write(&buf, binary.LittleEndian, int64(dataSecLen))
	_ = binary.Write(&buf, binary.LittleEndian, int32(1))
	_ = binary.Write(&buf, binary.LittleEndian, int64(rowLen))
	_ = binary.Write(&buf, binary.LittleEndian, dataTableOffset)
	_ = binary.Write(&buf, binary.LittleEndian, int32(1))
	_ = binary.Write(&buf, binary.LittleEndian, constTableOffset)
	_ = binary.Write(&buf, binary.LittleEndian, int32(1))
	_ = binary.Write(&buf, binary.LittleEndian, constSecOffset)
	_ = binary.Write(&buf, binary.LittleEndian, constSecLen)

	rb, err := DecodeRocoBin(buf.Bytes(), schema, "BinDataCompressed", loc)
	if err != nil {
		t.Fatalf("DecodeRocoBin BinDataCompressed: %v", err)
	}
	row := rb.Rows["101"]
	if row == nil {
		t.Fatalf("missing row 101 in %+v", rb.Rows)
	}
	if row["name"] != "火花" || row["desc"] != "向对手喷射火花造成火系伤害。" {
		t.Fatalf("unexpected decoded row: %+v", row)
	}
	if tags := asIntSlice(row["tags"]); len(tags) != 2 || tags[0] != 4 || tags[1] != 5 {
		t.Fatalf("unexpected tags: %+v", row["tags"])
	}
}

func TestBuildOfficialPayloadAndProposal(t *testing.T) {
	dir := t.TempDir()
	writeJSON := func(name string, v any) {
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), b, 0600); err != nil {
			t.Fatal(err)
		}
	}

	writeJSON("PETBASE_CONF.json", []map[string]any{
		{
			"id":                  1001,
			"name":                "测试火猫",
			"form":                "",
			"legal_petbase":       1,
			"stage":               3,
			"unit_type":           []int{4},
			"pictorial_book_id":   1,
			"level_skill_conf_id": 1001,
			"hp_max_race":         115,
			"phy_attack_race":     120,
			"spe_attack_race":     80,
			"phy_defence_race":    95,
			"spe_defence_race":    90,
			"speed_race":          110,
		},
	})
	writeJSON("SKILL_CONF.json", []map[string]any{
		{
			"id":             2001,
			"name":           "烈焰冲撞",
			"desc":           "<color=#ff0000>造成火系物理伤害。</color>",
			"Skill_Type":     1,
			"damage_type":    2,
			"skill_dam_type": 4,
			"energy_cost":    []int{2},
			"dam_para":       []int{85},
		},
	})
	writeJSON("LEVEL_SKILL_CONF.json", []map[string]any{
		{
			"id":    1001,
			"level": []map[string]any{{"param": 2001}},
		},
	})

	tables, err := LoadFromFlatJSONDir(dir)
	if err != nil {
		t.Fatalf("LoadFromFlatJSONDir: %v", err)
	}

	cat := &catalog.Catalog{
		SchemaVersion: 2,
		Types: []catalog.Type{
			{ID: 1, Code: "Normal", Name: "普通", VulnerableTo: []int{}, ResistantTo: []int{}},
			{ID: 3, Code: "Fire", Name: "火", VulnerableTo: []int{}, ResistantTo: []int{}},
		},
		Traits: []catalog.Trait{
			{ID: "trait-1", Name: "助燃", Description: "火系技能威力提升。"},
		},
		Skills: []catalog.Skill{
			{ID: 1, Name: "烈焰冲撞", Description: "造成火系物理伤害。", TypeID: 3, Category: "Physical Attack", EnergyCost: 2, Power: func() *float64 { v := 70.0; return &v }()},
		},
		Monsters: []catalog.Monster{
			{
				ID:               1,
				Name:             "测试火猫",
				DexNumber:        1,
				TypeIDs:          []int{3},
				TraitID:          "trait-1",
				Stats:            catalog.Stats{HP: 100, PhyAtk: 100, PhyDef: 90, MagAtk: 80, MagDef: 90, Speed: 100},
				Form:             "default",
				FormCategory:     "无多形态",
				EvolutionStage:   "高级形态",
				EvolutionMembers: []int{1},
				SourceRef:        &catalog.SourceRef{Provider: officialdex.Provider, ID: "101", Identity: "NO.001|测试火猫|"},
			},
		},
		Learnsets: []catalog.Learnset{
			{
				MonsterID: 1,
				Mode:      "own",
				Skills:    []catalog.LearnedSkill{{SkillID: 1, Source: "默认"}},
			},
		},
	}

	payload, err := BuildOfficialPayload(tables, cat)
	if err != nil {
		t.Fatalf("BuildOfficialPayload: %v", err)
	}
	proposal, err := officialdex.BuildCatalogProposal(cat, payload)
	if err != nil {
		t.Fatalf("BuildCatalogProposal: %v", err)
	}
	if proposal.HasBlockingIssues() {
		t.Fatalf("unexpected blocking issues: %+v", proposal.Issues)
	}
	if len(proposal.Changes) == 0 {
		t.Fatalf("expected changes from updated race stats and move power, got 0")
	}
}

func TestRealUnpackedBinIfPresent(t *testing.T) {
	binRoot := LocateBinRoot(filepath.Join(os.Getenv("APPDATA"), "小黑猫Wiki", "catalog-unpack", "nrc-unpack-cache"))
	if binRoot == "" {
		t.Skip("no real unpacked bin in appdata")
	}
	tables, err := LoadFromBinRoot(binRoot)
	if err != nil {
		t.Fatalf("LoadFromBinRoot real: %v", err)
	}
	catBytes, err := os.ReadFile(filepath.Join("..", "..", "data", "catalog.json"))
	if err != nil {
		t.Fatalf("read catalog.json: %v", err)
	}
	cat, err := catalog.Parse(catBytes)
	if err != nil {
		t.Fatalf("parse catalog.json: %v", err)
	}
	payload, err := BuildOfficialPayload(tables, cat)
	if err != nil {
		t.Fatalf("BuildOfficialPayload real: %v", err)
	}
	proposal, err := officialdex.BuildCatalogProposal(cat, payload)
	if err != nil {
		t.Fatalf("BuildCatalogProposal real: %v", err)
	}
	sourceCat, err := catalog.ImportLegacy(catalog.LegacyFiles{
		Monsters: proposal.Files.Monsters,
		Moves:    proposal.Files.Moves,
		Types:    proposal.Files.Types,
		Wiki:     proposal.Files.Wiki,
	})
	if err != nil {
		t.Fatal(err)
	}
	localSkillName := map[int]string{}
	for _, s := range cat.Skills {
		localSkillName[s.ID] = s.Name
	}
	sourceSkillName := map[int]string{}
	for _, s := range sourceCat.Skills {
		sourceSkillName[s.ID] = s.Name
	}
	var l579, s579 *catalog.Learnset
	for i := range cat.Learnsets {
		if cat.Learnsets[i].MonsterID == 579 {
			l579 = &cat.Learnsets[i]
		}
	}
	for i := range sourceCat.Learnsets {
		if sourceCat.Learnsets[i].MonsterID == 579 {
			s579 = &sourceCat.Learnsets[i]
		}
	}
	lMap := map[string]string{}
	for _, sk := range l579.Skills {
		lMap[localSkillName[sk.SkillID]] = sk.Source
	}
	sMap := map[string]string{}
	for _, sk := range s579.Skills {
		sMap[sourceSkillName[sk.SkillID]] = sk.Source
	}
	for nm, src := range sMap {
		if oldSrc, ok := lMap[nm]; !ok {
			t.Logf("579 CLIENT ADDED SKILL: %s (%s)", nm, src)
		} else if oldSrc != src {
			t.Logf("579 SOURCE CHANGED: %s local=%s client=%s", nm, oldSrc, src)
		}
	}
	for nm, src := range lMap {
		if _, ok := sMap[nm]; !ok {
			t.Logf("579 CLIENT REMOVED SKILL: %s (%s)", nm, src)
		}
	}
}
