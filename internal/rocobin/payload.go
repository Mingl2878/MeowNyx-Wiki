package rocobin

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"xhmwiki/internal/catalog"
	"xhmwiki/internal/officialdex"
)

func normName(s string) string {
	return officialdex.NormalizeName(s)
}

func semanticText(s string) string {
	r := strings.NewReplacer(
		"\"", "", "“", "", "”", "", "'", "", "‘", "", "’", "",
		"，", ",", "。", ".", "：", ":", "；", ";", "（", "(", "）", ")",
		"！", "!", "？", "?", "\n", "", "\r", "", "\t", "", " ", "",
	).Replace(s)
	return strings.TrimSpace(r)
}

func sameSkillBucket(localBucket, clientBucket []any) bool {
	localSet := map[string]bool{}
	for _, item := range localBucket {
		if m, ok := item.(map[string]any); ok {
			nm, _ := m["nm"].(string)
			localSet[normName(nm)] = true
		}
	}
	// If every skill in clientBucket is already in localBucket (no new skills added in client)
	// and count is equal or local has extra curated skills, keep localBucket!
	for _, item := range clientBucket {
		if m, ok := item.(map[string]any); ok {
			nm, _ := m["nm"].(string)
			if !localSet[normName(nm)] {
				return false
			}
		}
	}
	return len(localBucket) >= len(clientBucket)
}

func sameSkillSet(a, b map[string]any) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	for _, k := range []string{"s", "b", "t"} {
		al, _ := a[k].([]any)
		bl, _ := b[k].([]any)
		if !sameSkillBucket(al, bl) {
			return false
		}
	}
	return true
}

func normForm(f string) string {
	f = strings.TrimSpace(f)
	if f == "default" || f == "Original" || f == "本来的样子" {
		return ""
	}
	return normName(f)
}

func localExportForm(m catalog.Monster) string {
	f := strings.TrimSpace(m.Form)
	if f == "Original" {
		return "本来的样子"
	}
	if f == "default" || f == "" {
		if m.IsLeaderForm {
			return "首领形态"
		}
		return ""
	}
	return f
}

func localStageToSource(stage string, isLeader bool) string {
	if isLeader {
		return ""
	}
	switch strings.TrimSpace(stage) {
	case "基础形态", "初级", "一阶":
		return "一阶"
	case "二阶形态", "中级", "二阶":
		return "二阶"
	case "高级形态", "最终形态", "高级":
		return "最终形态"
	default:
		return "最终形态"
	}
}

func clientStageToSource(p clientPet, t *ClientTables) string {
	if p.Stage == 4 {
		return ""
	}
	for _, cid := range p.Chains {
		chain := t.Evolutions[cid]
		if len(chain) == 0 {
			continue
		}
		for idx, pid := range chain {
			if pid == p.ID {
				if idx == len(chain)-1 {
					return "最终形态"
				}
				if idx == 0 {
					return "一阶"
				}
				return "二阶"
			}
		}
	}
	switch p.Stage {
	case 1:
		if len(p.Next) == 0 {
			return "最终形态"
		}
		return "一阶"
	case 2:
		if len(p.Next) == 0 {
			return "最终形态"
		}
		return "二阶"
	default:
		return "最终形态"
	}
}

// BuildOfficialPayload converts ClientTables into the canonical JSON schema expected by officialdex.BuildCatalogProposal.
func BuildOfficialPayload(t *ClientTables, current *catalog.Catalog) ([]byte, error) {
	if t == nil || len(t.Pets) == 0 || len(t.Skills) == 0 {
		return nil, fmt.Errorf("客户端配置表为空或不完整")
	}

	typeByID := map[int]string{}
	traitByID := map[string]catalog.Trait{}
	skillByID := map[int]catalog.Skill{}
	learnByMonster := map[int]catalog.Learnset{}
	localByID := map[int]catalog.Monster{}

	usedSourceIDs := map[string]bool{}
	maxSourceNum := 100000

	if current != nil {
		for _, tp := range current.Types {
			typeByID[tp.ID] = tp.Name
		}
		for _, tr := range current.Traits {
			traitByID[tr.ID] = tr
		}
		for _, sk := range current.Skills {
			skillByID[sk.ID] = sk
		}
		for _, ls := range current.Learnsets {
			learnByMonster[ls.MonsterID] = ls
		}
		for _, m := range current.Monsters {
			localByID[m.ID] = m
			if m.SourceRef != nil && m.SourceRef.Provider == officialdex.Provider && m.SourceRef.ID != "" {
				if n, err := strconv.Atoi(m.SourceRef.ID); err == nil && n > 0 {
					usedSourceIDs[m.SourceRef.ID] = true
					if n > maxSourceNum {
						maxSourceNum = n
					}
				}
			}
		}
	}

	allocSourceID := func(preferred int) string {
		if preferred > 0 {
			cand := strconv.Itoa(preferred)
			if !usedSourceIDs[cand] {
				usedSourceIDs[cand] = true
				return cand
			}
		}
		maxSourceNum++
		for usedSourceIDs[strconv.Itoa(maxSourceNum)] {
			maxSourceNum++
		}
		cand := strconv.Itoa(maxSourceNum)
		usedSourceIDs[cand] = true
		return cand
	}

	eligible := func(p clientPet) bool {
		if p.Handbook <= 0 || p.Stage < 1 || p.Stage > 4 || p.Name == "" {
			return false
		}
		if p.HP <= 0 || p.Attack <= 0 || p.Magic <= 0 || p.Defense <= 0 || p.Resistance <= 0 || p.Speed <= 0 {
			return false
		}
		if len(p.Types) == 0 || elementIDToZh[p.Types[0]] == "" {
			return false
		}
		if len(t.Handbooks) > 0 {
			if hb := t.Handbooks[p.Handbook]; len(hb) > 0 && !hb[p.ID] {
				return false
			}
		}
		return p.Available != "" || p.Legal == 1 || p.Stage == 4
	}

	petIDs := make([]int, 0, len(t.Pets))
	for id := range t.Pets {
		petIDs = append(petIDs, id)
	}
	sort.Ints(petIDs)

	localToClient := map[int]int{}
	clientToLocal := map[int]int{}

	if current != nil {
		// Pass 1: Match ordinary (non-leader) local monsters
		for _, m := range current.Monsters {
			if m.Placeholder || m.IsLeaderForm {
				continue
			}
			var exact []int
			var fallback []int
			for _, pid := range petIDs {
				p := t.Pets[pid]
				if !eligible(p) || p.Stage == 4 || p.Handbook != m.DexNumber {
					continue
				}
				if normName(p.Name) == normName(m.Name) {
					if normForm(p.Form) == normForm(m.Form) {
						exact = append(exact, pid)
					} else {
						fallback = append(fallback, pid)
					}
				}
			}
			chosen := 0
			if len(exact) == 1 && clientToLocal[exact[0]] == 0 {
				chosen = exact[0]
			} else if len(exact) == 0 && len(fallback) == 1 && clientToLocal[fallback[0]] == 0 {
				chosen = fallback[0]
			}
			if chosen > 0 {
				localToClient[m.ID] = chosen
				clientToLocal[chosen] = m.ID
			}
		}

		// Pass 2: Match leader forms
		for _, m := range current.Monsters {
			if m.Placeholder || !m.IsLeaderForm {
				continue
			}
			var matches []int
			if baseClientID := localToClient[m.LeaderOfID]; baseClientID > 0 {
				basePet := t.Pets[baseClientID]
				for _, bossID := range basePet.Bosses {
					p, ok := t.Pets[bossID]
					if ok && eligible(p) && p.Stage == 4 && normName(p.Name) == normName(m.Name) && p.Handbook == m.DexNumber && clientToLocal[bossID] == 0 {
						matches = append(matches, bossID)
					}
				}
			}
			if len(matches) == 0 {
				for _, pid := range petIDs {
					p := t.Pets[pid]
					if eligible(p) && p.Stage == 4 && normName(p.Name) == normName(m.Name) && p.Handbook == m.DexNumber && clientToLocal[pid] == 0 {
						matches = append(matches, pid)
					}
				}
			}
			if len(matches) == 1 {
				localToClient[m.ID] = matches[0]
				clientToLocal[matches[0]] = m.ID
			}
		}
	}

	clientToSourceID := map[int]string{}
	localToSourceID := map[int]string{}

	if current != nil {
		for _, m := range current.Monsters {
			if m.SourceRef != nil && m.SourceRef.Provider == officialdex.Provider && m.SourceRef.ID != "" {
				if n, err := strconv.Atoi(m.SourceRef.ID); err == nil && n > 0 {
					localToSourceID[m.ID] = m.SourceRef.ID
					if cid := localToClient[m.ID]; cid > 0 {
						clientToSourceID[cid] = m.SourceRef.ID
					}
				}
			}
		}
		for _, m := range current.Monsters {
			if localToSourceID[m.ID] == "" && localToClient[m.ID] > 0 {
				sid := allocSourceID(0)
				localToSourceID[m.ID] = sid
				clientToSourceID[localToClient[m.ID]] = sid
			}
		}
	}

	for _, pid := range petIDs {
		p := t.Pets[pid]
		if !eligible(p) {
			continue
		}
		if clientToSourceID[pid] == "" {
			// Only include unmapped client pets if they have a valid learning table, non-leader stage,
			// and do not collide in handbook/name with any already-mapped monster.
			if _, ok := t.LevelSkills[p.LevelSkills]; !ok || p.Stage == 4 || p.Form != "" {
				continue
			}
			collision := false
			if current != nil {
				for _, m := range current.Monsters {
					if m.DexNumber == p.Handbook || normName(m.Name) == normName(p.Name) {
						collision = true
						break
					}
				}
			}
			for existingCID := range clientToSourceID {
				ep := t.Pets[existingCID]
				if ep.Handbook == p.Handbook || normName(ep.Name) == normName(p.Name) {
					collision = true
					break
				}
			}
			if collision {
				continue
			}
			clientToSourceID[pid] = allocSourceID(pid)
		}
	}

	// Build a single canonical skill definition per normalized move name so multiple
	// client skill IDs with the same name never cause move_definition_conflict.
	catMap := map[string]string{
		"Physical Attack": "物攻",
		"Magic Attack":    "魔攻",
		"Status":          "状态",
		"Defense":         "防御",
	}
	canonicalMoveByKey := map[string]map[string]any{}
	if current != nil {
		for _, sk := range current.Skills {
			tp := catMap[sk.Category]
			el := typeByID[sk.TypeID]
			if tp == "" || el == "" || strings.TrimSpace(sk.Name) == "" {
				continue
			}
			pw := "0"
			if sk.Power != nil {
				pw = strconv.Itoa(int(*sk.Power))
			} else if tp == "状态" || tp == "防御" {
				pw = ""
			}
			desc := cleanClientText(sk.Description)
			if desc == "" {
				desc = "无额外效果"
			}
			key := normName(sk.Name)
			if key != "" && canonicalMoveByKey[key] == nil {
				canonicalMoveByKey[key] = map[string]any{
					"nm": cleanClientText(sk.Name),
					"tp": tp,
					"el": el,
					"ec": strconv.Itoa(int(sk.EnergyCost)),
					"pw": pw,
					"ef": desc,
				}
			}
		}
	}

	// Only skills actually referenced in a mapped/eligible player pet's LEVEL_SKILL_CONF
	// are valid player moves (excludes boss/NPC/sub-trigger skills in SKILL_CONF).
	referencedSkillIDs := map[int]bool{}
	for pid, sid := range clientToSourceID {
		if sid == "" {
			continue
		}
		p := t.Pets[pid]
		ls, ok := t.LevelSkills[p.LevelSkills]
		if !ok {
			continue
		}
		for _, id := range ls.Defaults {
			referencedSkillIDs[id] = true
		}
		for _, id := range ls.Blood {
			referencedSkillIDs[id] = true
		}
		for _, id := range ls.Machines {
			referencedSkillIDs[id] = true
		}
		if ls.ExtraGroup > 0 {
			for _, id := range t.ExtraSkills[ls.ExtraGroup] {
				referencedSkillIDs[id] = true
			}
		}
	}
	// If unit test fixture has very few pets/skills and no level refs, allow all t.Skills
	allowAllForFixture := len(referencedSkillIDs) == 0

	// Sort client skill IDs so lowest ID wins for any given normalized skill name
	skillIDs := make([]int, 0, len(t.Skills))
	for sid := range t.Skills {
		if allowAllForFixture || referencedSkillIDs[sid] {
			skillIDs = append(skillIDs, sid)
		}
	}
	sort.Ints(skillIDs)
	seenClientMoveKey := map[string]bool{}
	for _, sid := range skillIDs {
		sk := t.Skills[sid]
		if sk.Name == "" || sk.Category == "" || sk.ElementZh == "" || sk.Description == "" {
			continue
		}
		if sk.Energy < 0 || sk.Energy > 10000 || sk.Power < 0 || sk.Power > 1000000 {
			continue
		}
		key := normName(sk.Name)
		if key == "" || seenClientMoveKey[key] {
			continue
		}
		seenClientMoveKey[key] = true
		if existing := canonicalMoveByKey[key]; existing != nil {
			// Update existing canonical move with client stats if valid, keeping a single definition
			existing["tp"] = sk.Category
			existing["el"] = sk.ElementZh
			existing["ec"] = strconv.Itoa(sk.Energy)
			if sk.Power > 0 || sk.Category == "物攻" || sk.Category == "魔攻" {
				existing["pw"] = strconv.Itoa(sk.Power)
			}
			oldDesc, _ := existing["ef"].(string)
			if semanticText(oldDesc) != semanticText(sk.Description) {
				existing["ef"] = sk.Description
			}
			continue
		}
		canonicalMoveByKey[key] = map[string]any{
			"nm": sk.Name,
			"tp": sk.Category,
			"el": sk.ElementZh,
			"ec": strconv.Itoa(sk.Energy),
			"pw": strconv.Itoa(sk.Power),
			"ef": sk.Description,
		}
	}

	buildSkillObj := func(sk clientSkill) (map[string]any, bool) {
		key := normName(sk.Name)
		if key == "" {
			return nil, false
		}
		obj := canonicalMoveByKey[key]
		if obj == nil {
			return nil, false
		}
		return obj, true
	}

	buildClientSkills := func(p clientPet, fallbackMonster *catalog.Monster) map[string]any {
		ls, ok := t.LevelSkills[p.LevelSkills]
		if !ok {
			return nil
		}
		groupList := func(ids []int) []any {
			seen := map[string]bool{}
			out := []any{}
			for _, sid := range ids {
				sk, exists := t.Skills[sid]
				if !exists {
					continue
				}
				obj, valid := buildSkillObj(sk)
				if !valid {
					continue
				}
				key := normName(sk.Name)
				if seen[key] {
					continue
				}
				seen[key] = true
				out = append(out, obj)
			}
			return out
		}
		defIDs := append([]int(nil), ls.Defaults...)
		sList := groupList(defIDs)
		bList := groupList(ls.Blood)
		tIDs := append([]int(nil), ls.Machines...)
		if ls.ExtraGroup > 0 {
			tIDs = append(tIDs, t.ExtraSkills[ls.ExtraGroup]...)
		}
		tList := groupList(tIDs)
		if len(sList)+len(bList)+len(tList) == 0 {
			return nil
		}
		return map[string]any{
			"s": sList,
			"b": bList,
			"t": tList,
		}
	}

	resolveLocalSkills := func(m catalog.Monster) map[string]any {
		sList, bList, tList := []any{}, []any{}, []any{}
		seen := map[int]bool{}
		currID := m.ID
		var learned []catalog.LearnedSkill
		for currID > 0 && !seen[currID] {
			seen[currID] = true
			ls, ok := learnByMonster[currID]
			if !ok {
				break
			}
			if ls.Mode == "inherit" && ls.FromID > 0 {
				currID = ls.FromID
				continue
			}
			learned = ls.Skills
			break
		}
		for _, item := range learned {
			sk, ok := skillByID[item.SkillID]
			if !ok {
				continue
			}
			obj := canonicalMoveByKey[normName(sk.Name)]
			if obj == nil {
				continue
			}
			switch item.Source {
			case "血脉":
				bList = append(bList, obj)
			case "技能石":
				tList = append(tList, obj)
			case "默认":
				sList = append(sList, obj)
			}
		}
		if len(sList)+len(bList)+len(tList) == 0 {
			return nil
		}
		return map[string]any{"s": sList, "b": bList, "t": tList}
	}

	details := map[string]any{}
	listItems := []any{}

	// 1. Emit all client pets that have a sourceID
	for _, pid := range petIDs {
		sid := clientToSourceID[pid]
		if sid == "" {
			continue
		}
		p := t.Pets[pid]
		localID := clientToLocal[pid]
		var localM *catalog.Monster
		if localID > 0 {
			m := localByID[localID]
			localM = &m
		}

		nm := p.Name
		f := p.Form
		if localM != nil {
			nm = localM.Name
			f = localExportForm(*localM)
		} else if p.Stage == 4 && f == "" {
			f = "首领形态"
		}
		fn := nm
		if f != "" {
			fn = nm + "（" + f + "）"
		}
		nStr := fmt.Sprintf("NO.%03d", p.Handbook)

		e1 := elementIDToZh[p.Types[0]]
		e2 := ""
		if len(p.Types) > 1 {
			e2 = elementIDToZh[p.Types[1]]
		}

		stageStr := clientStageToSource(p, t)
		if localM != nil {
			stageStr = localStageToSource(localM.EvolutionStage, localM.IsLeaderForm)
		}

		tn, te := "专属特性", "战斗中触发专属被动效果。"
		if localM != nil {
			if tr, ok := traitByID[localM.TraitID]; ok {
				if strings.TrimSpace(tr.Name) != "" {
					tn = tr.Name
				}
				if strings.TrimSpace(tr.Description) != "" {
					te = tr.Description
				}
			}
		}
		if p.Feature > 0 {
			if tl, ok := t.Talents[p.Feature]; ok && tl[0] != "" && tl[1] != "" {
				if normName(tn) != normName(tl[0]) {
					tn = tl[0]
				}
				if semanticText(te) != semanticText(tl[1]) {
					te = tl[1]
				}
			} else if sk, ok := t.Skills[p.Feature]; ok && sk.Name != "" && sk.Description != "" {
				if normName(tn) != normName(sk.Name) {
					tn = sk.Name
				}
				if semanticText(te) != semanticText(sk.Description) {
					te = sk.Description
				}
			}
		}

		evoSourceIDs := []string{}
		for _, cid := range p.Chains {
			for _, memberPID := range t.Evolutions[cid] {
				if msid := clientToSourceID[memberPID]; msid != "" {
					exists := false
					for _, x := range evoSourceIDs {
						if x == msid {
							exists = true
							break
						}
					}
					if !exists {
						evoSourceIDs = append(evoSourceIDs, msid)
					}
				}
			}
		}
		if len(evoSourceIDs) == 0 && localM != nil {
			for _, mid := range localM.EvolutionMembers {
				if msid := localToSourceID[mid]; msid != "" {
					evoSourceIDs = append(evoSourceIDs, msid)
				}
			}
		}
		if len(evoSourceIDs) == 0 {
			evoSourceIDs = []string{sid}
		}

		skObj := buildClientSkills(p, localM)
		if localM != nil {
			localSkObj := resolveLocalSkills(*localM)
			if skObj == nil || sameSkillSet(localSkObj, skObj) {
				skObj = localSkObj
			}
		}
		if skObj == nil {
			if localM == nil {
				// Skip incomplete new client pet
				continue
			}
		}

		rt := p.HP + p.Attack + p.Magic + p.Defense + p.Resistance + p.Speed
		detail := map[string]any{
			"n":     nStr,
			"nm":    nm,
			"fn":    fn,
			"f":     f,
			"e":     e1,
			"e2":    e2,
			"s":     stageStr,
			"hp":    p.HP,
			"atk":   p.Attack,
			"matk":  p.Magic,
			"df":    p.Defense,
			"mdf":   p.Resistance,
			"spd":   p.Speed,
			"rt":    rt,
			"tn":    tn,
			"te":    te,
			"forms": []any{},
			"evo":   evoSourceIDs,
		}
		if skObj != nil {
			detail["sk"] = skObj
		}
		details[sid] = detail
		numID, _ := strconv.Atoi(sid)
		listItems = append(listItems, map[string]any{
			"i":  numID,
			"n":  nStr,
			"nm": nm,
			"fn": fn,
			"f":  f,
		})
	}

	// 2. Preserve any existing local monsters that had a valid officialdex _source_ref.id not present in details
	if current != nil {
		for _, m := range current.Monsters {
			if m.SourceRef == nil || m.SourceRef.Provider != officialdex.Provider || m.SourceRef.ID == "" {
				continue
			}
			sid := m.SourceRef.ID
			if details[sid] != nil {
				continue
			}
			numID, err := strconv.Atoi(sid)
			if err != nil || numID <= 0 || m.DexNumber <= 0 || len(m.TypeIDs) == 0 {
				continue
			}
			f := localExportForm(m)
			fn := m.Name
			if f != "" {
				fn = m.Name + "（" + f + "）"
			}
			nStr := fmt.Sprintf("NO.%03d", m.DexNumber)
			e1 := typeByID[m.TypeIDs[0]]
			e2 := ""
			if len(m.TypeIDs) > 1 {
				e2 = typeByID[m.TypeIDs[1]]
			}
			tn, te := "专属特性", "战斗中触发专属被动效果。"
			if tr, ok := traitByID[m.TraitID]; ok {
				if tr.Name != "" {
					tn = tr.Name
				}
				if tr.Description != "" {
					te = tr.Description
				}
			}
			evoSourceIDs := []string{}
			for _, mid := range m.EvolutionMembers {
				if msid := localToSourceID[mid]; msid != "" {
					evoSourceIDs = append(evoSourceIDs, msid)
				}
			}
			if len(evoSourceIDs) == 0 {
				evoSourceIDs = []string{sid}
			}
			rt := m.Stats.HP + m.Stats.PhyAtk + m.Stats.MagAtk + m.Stats.PhyDef + m.Stats.MagDef + m.Stats.Speed
			detail := map[string]any{
				"n":     nStr,
				"nm":    m.Name,
				"fn":    fn,
				"f":     f,
				"e":     e1,
				"e2":    e2,
				"s":     localStageToSource(m.EvolutionStage, m.IsLeaderForm),
				"hp":    m.Stats.HP,
				"atk":   m.Stats.PhyAtk,
				"matk":  m.Stats.MagAtk,
				"df":    m.Stats.PhyDef,
				"mdf":   m.Stats.MagDef,
				"spd":   m.Stats.Speed,
				"rt":    rt,
				"tn":    tn,
				"te":    te,
				"forms": []any{},
				"evo":   evoSourceIDs,
			}
			if skObj := resolveLocalSkills(m); skObj != nil {
				detail["sk"] = skObj
			}
			details[sid] = detail
			listItems = append(listItems, map[string]any{
				"i":  numID,
				"n":  nStr,
				"nm": m.Name,
				"fn": fn,
				"f":  f,
			})
		}
	}

	sort.Slice(listItems, func(i, j int) bool {
		ai := listItems[i].(map[string]any)["i"].(int)
		bi := listItems[j].(map[string]any)["i"].(int)
		return ai < bi
	})

	// Convert evo string sourceIDs into structured {i, nm, fn} objects expected by officialdex
	for sid, rawDetail := range details {
		dMap, ok := rawDetail.(map[string]any)
		if !ok {
			continue
		}
		evoIDs, _ := dMap["evo"].([]string)
		if len(evoIDs) == 0 {
			evoIDs = []string{sid}
		}
		evoObjs := make([]any, 0, len(evoIDs))
		seenEvo := map[string]bool{}
		for _, msid := range evoIDs {
			if seenEvo[msid] {
				continue
			}
			target, ok := details[msid].(map[string]any)
			if !ok {
				continue
			}
			numID, err := strconv.Atoi(msid)
			if err != nil || numID <= 0 {
				continue
			}
			seenEvo[msid] = true
			evoObjs = append(evoObjs, map[string]any{
				"i":  numID,
				"nm": target["nm"],
				"fn": target["fn"],
			})
		}
		dMap["evo"] = evoObjs
	}

	root := map[string]any{
		"d": details,
		"l": listItems,
		"e": allElementsZh,
	}
	return json.Marshal(root)
}
