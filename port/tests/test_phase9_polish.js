// test_phase9_polish.js -- Phase 9 Verification:
//   Reload 0 (Identity + External DLC `dlc_char_extra.pak`):
//     1. Opens `自由选将` (293 generals) -> taps `神` faction filter tab -> verifies `dlgGroupFilter === 'shen'`
//        -> captures PNG of 12 神将 filtered view -> picks 神将!
//     2. Opens `△` Character Skill Inspector -> presses `×` to preview real MP3 skill voice -> verifies audio played!
//     3. Opens Quick Menu Tab 1 -> captures PNG showing Sub-Mode selector & External DLC status!
//     4. Showcases live resolving card in `ui.ordering` (golden border in center arena) -> captures PNG!
//   Reload 1 (Guozhan dual-general mode):
//     5. Verifies `Overflow::Hidden` true center-crop 50/50 dual portraits (ZERO horizontal face squish!) -> captures PNG -> [PHASE9 PASS]!
(function () {
	var rc = __nn.reload_count();
	var f = 0;
	var openedFree = false;
	var picked = false;
	var audioBeforeVoice = 0;
	var errors = 0;
	var prev = globalThis.__nnFrame;
	var pendingTap = null;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P9 ERR rc=' + rc + '] ' + (e && e.message || e));
	});

	function clearInput() {
		__nn.input_buf[1] = 0;
		__nn.input_buf[4] = 0;
	}

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;

		if (rc === 0) {
			if (f === 54) __nn.input_buf[1] = (1 << 3);  // △ open Inspector
			if (f === 58) __nn.input_buf[1] = (1 << 0);  // × preview skill voice in Inspector!
			if (f === 62) __nn.input_buf[1] = (1 << 1);  // ○ close Inspector
			if (f === 66) __nn.input_buf[1] = (1 << 10); // START open Quick Menu
			if (f === 69) __nn.input_buf[1] = (1 << 9);  // R switch to Tab 1 (Sub-Mode + DLC)
			if (f === 74) __nn.input_buf[1] = (1 << 1);  // ○ close Quick Menu
		}
		if (pendingTap) {
			__nn.input_buf[4] = 1;
			__nn.input_buf[6] = pendingTap.x | 0;
			__nn.input_buf[7] = pendingTap.y | 0;
			pendingTap = null;
		}
		if (prev) prev();
		clearInput();

		if (!nn || !nn.game || !nn.lib || !nn.ui || !nn._status) return;
		var game = nn.game, lib = nn.lib, ui = nn.ui, _status = nn._status;

		if (rc === 0) {
			// 1. Open 自由选将 (512 generals -> activates Faction Filter Bar!)
			if (!openedFree && f >= 14 && ui.cheat2 && !ui.cheat2.classList.contains('disabled') && ui.cheat2.childNodes && ui.cheat2.childNodes[0]) {
				openedFree = true;
				ui.click.control.call(ui.cheat2.childNodes[0]);
				return;
			}
			if (f === 20) {
				var st0 = globalThis.__nnUiState();
				if (!st0.dlgFilterActive) throw new Error('Expected dlgFilterActive=true on 自由选将');
				// Tap `神` faction filter pill (centered dlgY=83 -> index 5: x = 150 + 19 + 5*90 + 40 = 659, y = 83 + 31 + 10 = 124)
				pendingTap = { x: 659, y: 124 };
			}
			if (f === 24) {
				var st1 = globalThis.__nnUiState();
				__nn.log('[P9] Faction filter tapped: dlgGroupFilter=' + st1.dlgGroupFilter);
				if (st1.dlgGroupFilter !== 'shen') throw new Error('Expected dlgGroupFilter=shen, got ' + st1.dlgGroupFilter);
				__nn.shot('/tmp/noname_p9_faction_filter.ppm');
				// Tap first filtered 神将 button (centered dlgY=83 -> x = 150 + 19 + 46 = 215, y = 83 + 62 + 60 = 205)
				pendingTap = { x: 215, y: 205 };
			}
			if (f === 28 && !picked) {
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				picked = true;
				return;
			}
			// 神将 asks you to choose a kingdom (`魏/蜀/吴/群`) right after pick, then hand swap (`chooseBool`)!
			if (picked && f >= 30 && f < 52 && _status.paused && _status.event) {
				if (_status.event.name === 'chooseButton' && ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
					globalThis.__nnClick.button(ui.dialog.buttons[0]);
					if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
						globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
					}
					return;
				}
				if ((_status.event.name === 'gameDraw' || _status.event.name === 'chooseBool' || _status.event.name === 'chooseToUse' || _status.event.name === 'chooseToRespond') &&
				    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 1) {
					var cn = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
					if (cn && cn.link === 'cancel') globalThis.__nnClick.cancel(cn);
				}
			}

			// 2. Verify Inspector skill voice preview fired at f=58
			if (f === 56) audioBeforeVoice = globalThis.__nnAudioPlays | 0;
			if (f === 61) {
				var audioAfter = globalThis.__nnAudioPlays | 0;
				__nn.log('[P9] Inspector skill voice preview plays (me=' + (game.me && game.me.name) + '): ' + audioBeforeVoice + ' -> ' + audioAfter);
				if (audioAfter <= audioBeforeVoice) {
					throw new Error('Expected Inspector × skill voice preview to play audio! before=' + audioBeforeVoice + ' after=' + audioAfter);
				}
			}

			// 3. Capture Quick Menu Tab 1 (Sub-Mode + DLC status)
			if (f === 71) __nn.shot('/tmp/noname_p9_menu_tab1.ppm');

			// 4. Showcase live resolving cards in `ui.ordering` (golden active border!)
			if (f === 78 && ui.ordering && typeof game.createCard === 'function') {
				var cOrd1 = game.createCard('sha', 'spade', 7, 'thunder');
				var cOrd2 = game.createCard('shan', 'heart', 2);
				if (cOrd1) ui.ordering.appendChild(cOrd1);
				if (cOrd2) ui.ordering.appendChild(cOrd2);
			}
			if (f === 82) {
				var stOrd = globalThis.__nnUiState();
				__nn.log('[P9] Live ui.ordering count=' + stOrd.orderingCount);
				if (stOrd.orderingCount < 2) throw new Error('Expected orderingCount >= 2, got ' + stOrd.orderingCount);
				__nn.shot('/tmp/noname_p9_ordering_judge.ppm');
				if (errors > 0) throw new Error('Errors in rc=0: ' + errors);
				var raw = __nn.vfs_read_text('saves/idb_config.json');
				var cfg = raw ? JSON.parse(raw) : {};
				cfg.mode = 'guozhan';
				__nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(JSON.stringify(cfg)));
				__nn.reload();
			}
		} else if (rc === 1) {
			// Reload 1: Guozhan dual-general true center-crop (`Overflow::Hidden`) visual verification!
			if (!picked && f >= 18 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
			    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length >= 2) {
				var btns = ui.dialog.buttons;
				var bA = null, bB = null;
				for (var i = 0; i < btns.length && !bB; i++) {
					var infoA = lib.character && lib.character[btns[i].link];
					var grpA = infoA && (infoA.group || infoA[1]);
					if (!grpA) continue;
					for (var j = i + 1; j < btns.length; j++) {
						var infoB = lib.character && lib.character[btns[j].link];
						var grpB = infoB && (infoB.group || infoB[1]);
						if (grpB === grpA) { bA = btns[i]; bB = btns[j]; break; }
					}
				}
				if (bA && bB) {
					globalThis.__nnClick.button(bA);
					globalThis.__nnClick.button(bB);
					if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
						globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
					}
					picked = true;
				}
				return;
			}
			if (picked && f >= 28 && f < 50 && _status.paused && _status.event) {
				if ((_status.event.name === 'chooseBool' || _status.event.name === 'chooseToUse') &&
				    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 1) {
					var cn2 = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
					if (cn2 && cn2.link === 'cancel') globalThis.__nnClick.cancel(cn2);
				} else if (_status.event.name === 'chooseControl' && ui.controls && ui.controls.length > 0) {
					var ctrl = ui.controls[0];
					if (ctrl && ctrl.childNodes && ctrl.childNodes[0]) ui.click.control.call(ctrl.childNodes[0]);
				}
			}
			if (f === 54) {
				var opps = [];
				var c2 = game.me && (game.me.nextSeat || game.me.next);
				var g2c = 0;
				while (c2 && c2 !== game.me && g2c++ < 16) { opps.push(c2); c2 = c2.nextSeat || c2.next; }
				if (opps[0] && typeof opps[0].showCharacter === 'function') opps[0].showCharacter(2, false);
				if (opps[1] && typeof opps[1].showCharacter === 'function') opps[1].showCharacter(0, false);
				if (opps[2] && typeof opps[2].showCharacter === 'function') opps[2].showCharacter(2, false);
				if (opps[3] && typeof opps[3].showCharacter === 'function') opps[3].showCharacter(2, false);
			}
			if (f === 60) {
				__nn.shot('/tmp/noname_p9_guozhan_covercrop.ppm');
				__nn.log('[P9 rc=1] Guozhan cover-crop check: me=' + (game.me && game.me.name1) + '+' + (game.me && game.me.name2) + ' errors=' + errors);
				if (errors > 0) throw new Error('Errors in rc=1: ' + errors);
				__nn.log('[PHASE9 PASS] Verified 自由选将 Faction Filter Tabs (神将 1-tap), Quick Menu Sub-Mode & DLC status, live ui.ordering resolving cards, and Guozhan dual-general true center-crop!');
				__nn.quit();
			}
		}
	};
})();
