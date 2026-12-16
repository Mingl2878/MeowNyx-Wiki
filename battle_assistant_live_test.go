package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestBattleLiveSnapshotBeforeSettlement(t *testing.T) {
	assembler := NewBattleStreamAssembler()
	openFrame := []byte(`{"opcode":4886,"meaning":"ZoneBattleEnterNotify","content":{"init_info":{"battle_id":"998877","player_team":[{"base":{"side":0},"pets":[{"battle_inside_pet_info":{"pet_id":101,"conf_id":10001,"pos":0},"battle_common_pet_info":{"conf_id":10001,"level":60}}]}],"enemy_team":[{"base":{"side":1},"pets":[{"battle_inside_pet_info":{"pet_id":202,"conf_id":10002,"is_entered":true,"enter_index":1},"battle_common_pet_info":{"conf_id":10002,"level":60}}]}]}}}`)
	records, accepted, err := assembler.Push(openFrame)
	if err != nil || !accepted || len(records) != 0 {
		t.Fatalf("unexpected open Push result: records=%d accepted=%v err=%v", len(records), accepted, err)
	}
	snap, ok := assembler.CurrentSnapshot()
	if !ok || snap == nil {
		t.Fatal("expected CurrentSnapshot to return open mid-battle snapshot before settlement")
	}
	if snap.ID != "rkpp:998877" || len(snap.Sides["me"].Pets) != 1 || len(snap.Sides["enemy"].Pets) != 1 {
		t.Fatalf("unexpected snapshot content: %+v", snap)
	}

	svc, err := NewBattleService(filepath.Join(t.TempDir(), "battles.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	svc.relayMu.Lock()
	svc.relayAssembler = assembler
	svc.relayMu.Unlock()

	mux := http.NewServeMux()
	svc.Register(mux)
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8788/api/battles/live-snapshot", nil)
	req.RemoteAddr = "127.0.0.1:54321"
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("live-snapshot returned %d: %s", w.Code, w.Body.String())
	}
	var resp struct {
		Relay        BattleRelayStatus `json:"relay"`
		ActiveBattle *BattleRecord     `json:"activeBattle"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.ActiveBattle == nil || resp.ActiveBattle.ID != "rkpp:998877" {
		t.Fatalf("unexpected activeBattle in response: %+v", resp)
	}
}
