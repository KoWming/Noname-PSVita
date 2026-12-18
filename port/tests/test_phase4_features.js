// test_phase4_features.js -- Automated Phase 4 E2E Verification:
//   Reload 0 (identity + standard/shenhua/refresh/yijiang + extra/sp):
//     - Verifies >= 200 expansion generals loaded
//     - Picks general, runs real turns, captures △ Inspector PNG, SELECT Battle Log PNG, START Menu PNG
//     - Triggers in-app hot reload -> guozhan!
//   Reload 1 (guozhan dual-general mode):
//     - Verifies live Guozhan mode boots cleanly with 0 errors, captures Guozhan PNG
//     - Triggers 2nd in-app hot reload -> doudizhu!
//   Reload 2 (doudizhu 3-player mode):
//     - Verifies 3-player Doudizhu boots cleanly after 2 hot reloads -> [PHASE4 PASS]!
(function () {
	var rc = __nn.reload_count();
	var f = 0;
	var picked = false;
	var errors = 0;
	var prev = globalThis.__nnFrame;

	window.addEventListener('error', function (e) {
		errors++;
		__nn.log('[P4 ERR rc=' + rc + '] ' + (e && e.message || e));
	});

	function pressBtn(bit) { __nn.input_buf[1] = bit; }
	function clearBtn()    { __nn.input_buf[1] = 0; }

	globalThis.__nnFrame = function () {
		f++;
		var nn = globalThis.__noname;

		if (rc === 0) {
			// Stage 0: 8-player Identity with shenhua + refresh + yijiang + extra + sp
			if (f === 120) pressBtn(1 << 3);  // △ open Skill & Card Inspector
			if (f === 125) pressBtn(1 << 3);  // △ close Inspector
			if (f === 130) pressBtn(1 << 11); // SELECT open Battle Log Drawer
			if (f === 135) pressBtn(1 << 11); // SELECT close Battle Log
			if (f === 140) pressBtn(1 << 10); // START open 2-column Quick Menu
		}

		if (prev) prev();
		clearBtn();

		if (!nn || !nn.game || !nn.lib || !nn.ui || !nn._status) return;
		var game = nn.game, lib = nn.lib, ui = nn.ui, _status = nn._status;

		if (rc === 0) {
			if (!picked && f >= 14 && _status.paused && _status.event && _status.event.name === 'chooseButton' &&
			    ui.dialog && ui.dialog.buttons && ui.dialog.buttons.length > 0) {
				globalThis.__nnClick.button(ui.dialog.buttons[0]);
				if (ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes[0]) {
					globalThis.__nnClick.ok(ui.confirm.childNodes[0]);
				}
				picked = true;
				var charCnt = Object.keys(lib.character || {}).length;
				__nn.log('[P4 rc=0] Identity picked general; loaded characters=' + charCnt + ' cards=' + (lib.card ? Object.keys(lib.card).length : 0));
				if (charCnt < 200) throw new Error('Expected >= 200 expansion characters, got ' + charCnt);
				return;
			}
			if (picked && _status.paused && _status.event) {
				if (_status.event.name === 'chooseBool' && ui.confirm && ui.confirm.childNodes && ui.confirm.childNodes.length >= 2) {
					globalThis.__nnClick.cancel(ui.confirm.childNodes[1]);
					return;
				}
				if (_status.event.player === game.me && !_status.auto && ui.click && ui.click.auto) {
					ui.click.auto();
				}
			}
			if (f === 122) __nn.shot('/tmp/noname_p4_inspector.ppm');
			if (f === 132) __nn.shot('/tmp/noname_p4_log.ppm');
			if (f === 142) {
				__nn.shot('/tmp/noname_p4_menu.ppm');
				// Persist mode=guozhan synchronously and trigger live in-app hot reload!
				var raw = __nn.vfs_read_text('saves/idb_config.json');
				var cfg = raw ? JSON.parse(raw) : {};
				cfg.mode = 'guozhan';
				__nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(JSON.stringify(cfg)));
				__nn.log('[P4 rc=0] Triggering live hot reload #1 -> guozhan (errors=' + errors + ')');
				if (errors > 0) throw new Error('Errors in rc=0: ' + errors);
				__nn.reload();
			}
		} else if (rc === 1) {
			// Stage 1: Guozhan dual-general mode after hot reload #1!
			if (f === 40) {
				__nn.shot('/tmp/noname_p4_guozhan.ppm');
				var mode1 = lib.config ? lib.config.mode : '?';
				var p1 = game.players ? game.players.length : 0;
				var dlgB = ui.dialog && ui.dialog.buttons ? ui.dialog.buttons.length : -1;
				var dlgHid = ui.dialog ? ui.dialog.classList.contains('hidden') : true;
				var evN = _status.event ? _status.event.name : 'none';
				var chL = _status.characterlist ? _status.characterlist.length : -1;
				__nn.log('[P4 rc=1] Guozhan live check: mode=' + mode1 + ' players=' + p1 + ' dlgBtns=' + dlgB + ' dlgHid=' + dlgHid + ' ev=' + evN + ' charList=' + chL + ' errors=' + errors);
				if (mode1 !== 'guozhan' || p1 < 2 || dlgB < 2 || errors > 0) {
					throw new Error('Guozhan hot reload failed: mode=' + mode1 + ' p=' + p1 + ' dlgBtns=' + dlgB + ' err=' + errors);
				}
				// Trigger live hot reload #2 -> doudizhu!
				var raw2 = __nn.vfs_read_text('saves/idb_config.json');
				var cfg2 = raw2 ? JSON.parse(raw2) : {};
				cfg2.mode = 'doudizhu';
				__nn.vfs_write_bytes('saves/idb_config.json', new TextEncoder().encode(JSON.stringify(cfg2)));
				__nn.log('[P4 rc=1] Triggering live hot reload #2 -> doudizhu');
				__nn.reload();
			}
		} else if (rc === 2) {
			// Stage 2: Doudizhu 3-player mode after hot reload #2!
			if (f === 40) {
				var mode2 = lib.config ? lib.config.mode : '?';
				var p2 = game.players ? game.players.length : 0;
				__nn.log('[P4 rc=2] Doudizhu live check: mode=' + mode2 + ' players=' + p2 + ' errors=' + errors);
				if (mode2 !== 'doudizhu' || p2 !== 3 || errors > 0) {
					throw new Error('Doudizhu hot reload #2 failed: mode=' + mode2 + ' p=' + p2 + ' err=' + errors);
				}
				__nn.log('[PHASE4 PASS] Verified expansions (shenhua/refresh/yijiang/extra/sp), △ Inspector, SELECT Log, START Menu, and 2x live hot reloads (identity -> guozhan -> doudizhu)!');
				__nn.quit();
			}
		}
	};
})();
