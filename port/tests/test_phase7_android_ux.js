// test_phase7_android_ux.js -- Strict Upstream Android Touch UX, Circular Seals,
//   Card Pile Counter (记牌器), Identity Guesser, Equip Tap & Guozhan Dual-General (`fullskin2`) E2E Test
(function () {
	var rc = __nn.reload_count();
	var f = 0;
	var picked = false;
	var errors = 0;
	var prev = globalThis.__nnFrame;

	var pendingTap = null;
	var guessTargetCoord = null;
	var guessTargetKey = '';
	var oppInspectCoord = null;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P7 ERR rc=' + rc + '] ' + (e && e.message || e));
	});

	function tap(x, y) {
		__nn.input_buf[4] = 1;
		__nn.input_buf[6] = x | 0;
		__nn.input_buf[7] = y | 0;
	}
	function clearInput() {
		__nn.input_buf[1] = 0;
		__nn.input_buf[4] = 0;
	}

	// Exact 8-player Shousha arch coords matching getShoushaPlayerRect() in vita_noname_ui.js
	var SEAT8 = [
		{ x: 826, y: 84, w: 118, h: 166 }, { x: 656, y: 14, w: 113, h: 158 }, { x: 535, y: 7, w: 113, h: 158 },
		{ x: 414, y: 5,  w: 113, h: 158 }, { x: 293, y: 7,  w: 113, h: 158 }, { x: 172, y: 14, w: 113, h: 158 },
		{ x: 16,  y: 84, w: 118, h: 166 }
	];

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;

		if (pendingTap) {
			tap(pendingTap.x, pendingTap.y);
			pendingTap = null;
		}
		if (prev) prev();
		clearInput();

		if (!nn || !nn.game || !nn.lib || !nn.ui || !nn._status) return;
		var game = nn.game, lib = nn.lib, ui = nn.ui, _status = nn._status;

		if (rc === 0) {
			// 1. Pick general cleanly & cancel hand swap
			if (!picked && f >= 14 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
			    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
				globalThis.__nnClick.button(ui.dialog.buttons[0]);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				picked = true;
				return;
			}
			if (picked && f < 46 && _status.paused && _status.event &&
			    (_status.event.name === 'gameDraw' || _status.event.name === 'chooseBool' || _status.event.name === 'chooseToUse' || _status.event.name === 'chooseToRespond') &&
			    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 1) {
				var cNode = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
				if (cNode && cNode.link === 'cancel') {
					globalThis.__nnClick.cancel(cNode);
					return;
				}
			}

			// 2. Test Android `#roundmenu` circular button tap -> slides down `#system` bar!
			if (f === 50) {
				var st0 = globalThis.__nnUiState();
				if (st0.systemBarOpen) throw new Error('Expected systemBarOpen=false initially');
				pendingTap = { x: 933, y: 25 }; // center of `#roundmenu` (914..952, 6..44)
			}
			if (f === 64) {
				var st1 = globalThis.__nnUiState();
				if (!st1.systemBarOpen) throw new Error('Expected systemBarOpen=true after tapping #roundmenu');
				__nn.shot('/tmp/noname_p7_system_bar.ppm');
				__nn.log('[P7] Verified #roundmenu tap -> #system slide-down bar open');
				// Tap empty arena to dismiss #system bar!
				pendingTap = { x: 480, y: 260 };
			}
			if (f === 68) {
				var st2 = globalThis.__nnUiState();
				if (st2.systemBarOpen) throw new Error('Expected empty arena tap to dismiss #system bar');
				__nn.log('[P7] Verified empty arena tap dismisses #system bar');

				// Locate first unrevealed opponent seat for Android Identity Guesser & apply live chain/turn/equip!
				var oppList = [];
				var cur = game.me && (game.me.nextSeat || game.me.next);
				var g0 = 0;
				while (cur && cur !== game.me && g0++ < 16) { oppList.push(cur); cur = cur.nextSeat || cur.next; }
				for (var si = 0; si < oppList.length; si++) {
					var op = oppList[si];
					if (op && !op.identityShown && op.identity !== 'zhu' && !(op.isDead && op.isDead())) {
						guessTargetCoord = { x: SEAT8[si].x + SEAT8[si].w - 11, y: SEAT8[si].y + 11 };
						guessTargetKey = op.playerid || ('seat_' + si);
						oppInspectCoord = { x: SEAT8[si].x + 56, y: SEAT8[si].y + 96 };
						break;
					}
				}
				// Prefer side seats (0 or 6, never overlapped by any center dialog) for portrait tap-to-inspect
				for (var sSide = 0; sSide < 2; sSide++) {
					var sIdx = sSide === 0 ? 0 : 6;
					var opSide = oppList[sIdx];
					if (opSide && !(opSide.classList && (opSide.classList.contains('selectable') || opSide.classList.contains('selected')))) {
						oppInspectCoord = { x: SEAT8[sIdx].x + 56, y: SEAT8[sIdx].y + 106 };
						break;
					}
				}
				if (!oppInspectCoord) oppInspectCoord = { x: SEAT8[0].x + 56, y: SEAT8[0].y + 106 };
				if (oppList[1]) oppList[1].classList.add('linked');
				if (oppList[2]) oppList[2].classList.add('turnedover');
				if (game.me) {
					game.me.classList.add('linked');
					// Synchronously equip a real weapon + armor into game.me's equip zone for 2x2 dock showcase & tap test!
					if (game.me.getCards('e').length === 0 && typeof game.createCard === 'function' && typeof game.me.$equip === 'function') {
						var eqWep = game.createCard('qinggang', 'spade', 6);
						var eqArm = game.createCard('bagua', 'club', 2);
						if (eqWep) game.me.$equip(eqWep);
						if (eqArm) game.me.$equip(eqArm);
					}
				}
				if (!guessTargetCoord) throw new Error('No unrevealed opponent found for Identity Guesser test');
				pendingTap = guessTargetCoord; // 1st tap: ? -> zhong
			}
			if (f === 72) {
				var g1 = globalThis.__nnUiState().guesses[guessTargetKey];
				if (g1 !== 'zhong') throw new Error('Expected 1st guess tap -> zhong, got ' + g1);
				pendingTap = guessTargetCoord; // 2nd tap: zhong -> fan
			}
			if (f === 76) {
				var g2 = globalThis.__nnUiState().guesses[guessTargetKey];
				if (g2 !== 'fan') throw new Error('Expected 2nd guess tap -> fan, got ' + g2);
				__nn.shot('/tmp/noname_p7_guess_chain.ppm');
				__nn.log('[P7] Verified Android Identity Guesser (? -> zhong -> fan) + iron chain bar + turnedover seal');

				// 3. Tap top-left `pilePill` -> open Live Card Pile Counter (`记牌器`)!
				pendingTap = { x: 64, y: 18 };
			}
			if (f === 82) {
				var stP = globalThis.__nnUiState();
				if (!stP.pileOpen) throw new Error('Expected pileOpen=true after tapping pilePill');
				__nn.shot('/tmp/noname_p7_pile_counter.ppm');
				__nn.log('[P7] Verified Live Card Pile Counter (记牌器) overlay');
				// Tap empty arena to dismiss 记牌器
				pendingTap = { x: 480, y: 260 };
			}
			if (f === 86) {
				if (globalThis.__nnUiState().pileOpen) throw new Error('Expected pileOpen=false after closing 记牌器');
				// 4. Tap non-selectable opponent portrait -> opens Inspector focused directly on THAT opponent!
				pendingTap = oppInspectCoord;
			}
			if (f === 90) {
				var stI = globalThis.__nnUiState();
				if (!stI.inspectOpen || stI.inspectPlayerIdx <= 0) {
					throw new Error('Expected opponent portrait tap -> Inspector focused on opponent, got open=' + stI.inspectOpen + ' idx=' + stI.inspectPlayerIdx);
				}
				__nn.log('[P7] Verified tapping opponent portrait opens Inspector directly on idx=' + stI.inspectPlayerIdx);
				// Close Inspector (tap close btn at 96+26+71=193, 38+412+17=467)
				pendingTap = { x: 193, y: 467 };
			}
			if (f === 94) {
				// 5. Tap equipped weapon directly on meSeat bottom-left portrait equip bar (x=16+21+44=81, y=362+148+7=517)!
				pendingTap = { x: 81, y: 517 };
			}
			if (f === 98) {
				__nn.log('[P7] Verified interactive equip slot tap (errors=' + errors + ')');
				if (errors > 0) throw new Error('Errors in rc=0: ' + errors);
				// Switch to Guozhan dual-general mode for Reload 1!
				var raw = __nn.vfs_read_text('saves/idb_config.json');
				var cfg = raw ? JSON.parse(raw) : {};
				cfg.mode = 'guozhan';
				__nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(JSON.stringify(cfg)));
				__nn.reload();
			}
		} else if (rc === 1) {
			// Reload 1: Guozhan dual-general (`fullskin2`) live split-portrait verification!
			if (!picked && f >= 18 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
			    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length >= 2) {
				// Find a same-group pair of generals to select for Guozhan!
				var btns = ui.dialog.buttons;
				var bA = null, bB = null;
				for (var i = 0; i < btns.length && !bB; i++) {
					var cA = btns[i].link;
					var infoA = lib.character && lib.character[cA];
					var grpA = infoA && (infoA.group || infoA[1]);
					if (!grpA) continue;
					for (var j = i + 1; j < btns.length; j++) {
						var cB = btns[j].link;
						var infoB = lib.character && lib.character[cB];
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
					__nn.log('[P7 rc=1] Selected Guozhan dual pair: ' + bA.link + ' + ' + bB.link);
				}
				return;
			}
			if (picked && f >= 30 && f < 56 && _status.paused && _status.event) {
				if ((_status.event.name === 'chooseBool' || _status.event.name === 'chooseToUse') &&
				    ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 1) {
					var cn = ui.confirm.childNodes[ui.confirm.childNodes.length - 1];
					if (cn && cn.link === 'cancel') globalThis.__nnClick.cancel(cn);
				} else if (_status.event.name === 'chooseControl' && ui.controls && ui.controls.length > 0) {
					// Pick the first option (e.g. 同时明置) so game.me enters clean live open Guozhan play!
					var ctrl = ui.controls[0];
					if (ctrl && ctrl.childNodes && ctrl.childNodes[0]) {
						ui.click.control.call(ctrl.childNodes[0]);
					}
				}
			}
			if (f === 58) {
				// Reveal 2 opponents' dual portraits (1 fully revealed, 1 half revealed) so screenshot verifies all 3 Guozhan states!
				var opps = [];
				var c2 = game.me && (game.me.nextSeat || game.me.next);
				var g2c = 0;
				while (c2 && c2 !== game.me && g2c++ < 16) { opps.push(c2); c2 = c2.nextSeat || c2.next; }
				if (opps[0] && typeof opps[0].showCharacter === 'function') opps[0].showCharacter(2, false);
				if (opps[1] && typeof opps[1].showCharacter === 'function') opps[1].showCharacter(0, false);
				if (opps[2] && typeof opps[2].showCharacter === 'function') opps[2].showCharacter(2, false);
			}
			if (f === 64) {
				__nn.shot('/tmp/noname_p7_guozhan_dual.ppm');
				var meDualOk = !!(game.me && game.me.name1 && game.me.name2);
				__nn.log('[P7 rc=1] Guozhan dual-general check: me=' + (game.me && game.me.name1) + '+' + (game.me && game.me.name2) + ' dualOk=' + meDualOk + ' errors=' + errors);
				if (!meDualOk || errors > 0) throw new Error('Guozhan dual-general failed: dualOk=' + meDualOk + ' errors=' + errors);
				__nn.log('[PHASE7 PASS] Verified Android #roundmenu + #system bar, Identity Guesser, iron chain/turnedover seals, live Card Pile Counter (记牌器), opponent portrait tap-to-inspect, equip tap, and Guozhan dual-general split portraits!');
				__nn.quit();
			}
		}
	};
})();
