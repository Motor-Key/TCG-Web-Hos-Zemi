// ==========================================
// 対戦盤面ロジック・UI描画（battle.html用）
// ==========================================
(function() {
    let activeDeckNames = [];
    let myState = createInitialState();
    let oppState = null;

    let pendingDyeHandIndex = null;
    let pendingDamageAmount = 0;

    function createInitialState() {
        return {
            name: 'プレイヤー',
            life: 20,
            deck: [],
            hand: [],
            field: [],
            en: [],
            graveyard: [],
            turn: 0,
            isFirstPlayer: false,
            dyedThisTurn: false
        };
    }

    // 通信イベントの接続
    TCG.BattleNet.onStatusChange = (text, cls) => setConnBadge(text, cls);
    TCG.BattleNet.onLog = (kind, text) => addLog(kind, text);
    TCG.BattleNet.onConnected = () => {
        TCG.BattleNet.send({ type: 'SYNC_STATE', state: getPublicState() });
    };
    TCG.BattleNet.onMessage = (msg) => handleIncomingMessage(msg);

    // ===== 初期化：カードDB＆保存デッキ一覧の読み込み =====
    async function initBattleApp() {
        TCG.DeckStorage.init();
        const infoEl = document.getElementById('deck-load-info');

        try {
            await TCG.CardDB.loadCards();
            refreshLobbyDeckSelect();

            const activeDeck = TCG.DeckStorage.getActiveDeck();
            const validCount = activeDeck.cards.filter(n => TCG.CardDB.map[n]).length;
            if (validCount > 0) {
                infoEl.innerHTML = `✅ カードDB <strong>${TCG.CardDB.list.length}種</strong> 読込完了 ／ 選択中デッキ「<strong>${TCG.escapeHtml(activeDeck.name)}</strong>」: <strong>${validCount}枚</strong>`;
            } else {
                infoEl.innerHTML = `⚠️ カードDB <strong>${TCG.CardDB.list.length}種</strong> 読込完了（選択中デッキが空です。「デッキコードから読込」か「テスト用仮デッキを自動生成」が使えます）`;
            }
        } catch (err) {
            console.error(err);
            infoEl.innerHTML = '<span style="color:#f87171;">❌ カードデータの読み込みに失敗しました。ネット接続を確認して再読み込みしてください。</span>';
        }
    }

    function refreshLobbyDeckSelect() {
        const select = document.getElementById('lobbyDeckSelect');
        if (!select) return;

        const decks = TCG.DeckStorage.getAllDecks();
        const active = TCG.DeckStorage.getActiveDeck();

        select.innerHTML = '';
        decks.forEach(d => {
            const validCount = d.cards.filter(n => TCG.CardDB.map[n]).length;
            const opt = document.createElement('option');
            opt.value = d.id;
            opt.textContent = `${d.name} (${validCount}枚)`;
            if (d.id === active.id) opt.selected = true;
            select.appendChild(opt);
        });

        applySelectedLobbyDeck();
    }

    window.onLobbyDeckChange = function() {
        const select = document.getElementById('lobbyDeckSelect');
        if (!select) return;
        TCG.DeckStorage.setActiveDeck(select.value);
        applySelectedLobbyDeck();
    };

    function applySelectedLobbyDeck() {
        const active = TCG.DeckStorage.getActiveDeck();
        activeDeckNames = active.cards.filter(n => TCG.CardDB.map[n]);

        // 20枚デッキなら簡易ルール、40枚デッキなら通常ルールに自動合わせ
        const ruleSelect = document.getElementById('ruleMode');
        if (ruleSelect) {
            if (activeDeckNames.length === TCG.CONFIG.RULES.SIMPLE_DECK_CARDS) {
                ruleSelect.value = 'simple';
            } else if (activeDeckNames.length === TCG.CONFIG.RULES.MAX_DECK_CARDS) {
                ruleSelect.value = 'normal';
            }
        }

        const infoEl = document.getElementById('deck-load-info');
        if (infoEl && TCG.CardDB.loaded) {
            infoEl.innerHTML = `✅ カードDB <strong>${TCG.CardDB.list.length}種</strong> ／ 選択中「<strong>${TCG.escapeHtml(active.name)}</strong>」: <strong>${activeDeckNames.length}枚</strong>`;
        }
    }

    // ロビーから直接デッキコードを読み込む（シークレットブラウザ検証に便利）
    window.importDeckCodeInLobby = function() {
        const code = prompt('デッキコード（TCGDECK1:...）を貼り付けてください');
        if (code === null || !code.trim()) return;
        const res = TCG.DeckStorage.importDeckCode(code);
        if (!res.ok) {
            alert(res.message);
            return;
        }
        refreshLobbyDeckSelect();
        alert(`デッキ「${res.deck.name}」（${res.deck.cards.length}枚）を読み込み、選択状態にしました！`);
    };

    window.generateSampleDeck = function() {
        if (TCG.CardDB.list.length === 0) {
            alert('カードデータがまだ読み込まれていません。');
            return;
        }
        const targetCount = document.getElementById('ruleMode').value === 'simple'
            ? TCG.CONFIG.RULES.SIMPLE_DECK_CARDS
            : TCG.CONFIG.RULES.MAX_DECK_CARDS;
        activeDeckNames = [];
        let idx = 0;
        while (activeDeckNames.length < targetCount) {
            const card = TCG.CardDB.list[idx % TCG.CardDB.list.length];
            activeDeckNames.push(card.name);
            idx++;
        }
        document.getElementById('deck-load-info').innerHTML = `🧪 テスト用仮デッキ（<strong>${activeDeckNames.length}枚</strong>）をセットしました！`;
    };

    // ===== ルーム開始・1人回し開始 =====
    window.startSoloMode = function() {
        if (!ensureDeckReady()) return;
        TCG.BattleNet.mode = 'solo';
        enterBattleScreen();
        setConnBadge('1人回しモード', 'solo');
        document.getElementById('opponent-area').style.display = 'none';
        document.getElementById('room-label').textContent = 'SOLO';
        addLog('sys', '1人回しモードを開始しました。');
    };

    window.startRoom = function(role) {
        if (!ensureDeckReady()) return;
        const pass = document.getElementById('roomPassphrase').value.trim();
        if (!pass) {
            alert('合言葉を入力してください！');
            return;
        }
        document.getElementById('btnHost').disabled = true;
        document.getElementById('btnJoin').disabled = true;
        updateLobbyMsg(role === 'host' ? `ルーム「${pass}」を作成中...` : `ルーム「${pass}」へ接続中...`);

        TCG.BattleNet.connectPeerJS(
            role,
            pass,
            (isHost) => {
                enterBattleScreen();
                document.getElementById('room-label').textContent = `合言葉: ${pass}`;
                if (isHost) {
                    addLog('sys', `合言葉「${pass}」で待機中。相手が同じ合言葉で「参加」を押すと合流します。`);
                }
            },
            (errMsg) => {
                updateLobbyMsg('❌ ' + errMsg);
                document.getElementById('btnHost').disabled = false;
                document.getElementById('btnJoin').disabled = false;
            }
        );
    };

    function ensureDeckReady() {
        if (activeDeckNames.length === 0) {
            if (confirm('選択中のデッキが空です。スプレッドシートのカードからテスト用仮デッキを自動生成して開始しますか？')) {
                window.generateSampleDeck();
                return activeDeckNames.length > 0;
            }
            return false;
        }
        return true;
    }

    function enterBattleScreen() {
        document.getElementById('lobby-screen').style.display = 'none';
        document.getElementById('battle-screen').style.display = 'flex';
        window.resetGame(false);
    }

    // ===== ゲーム盤面リセット＆初期ドロー =====
    window.resetGame = function(ask = true) {
        if (ask && !confirm('自分の盤面を初期状態にリセットしますか？')) return;

        const isSimple = document.getElementById('ruleMode').value === 'simple';
        const cfg = isSimple ? TCG.CONFIG.RULES.SIMPLE : TCG.CONFIG.RULES.NORMAL;

        myState = createInitialState();
        myState.name = document.getElementById('playerName').value.trim() || 'プレイヤー';
        myState.life = cfg.life;
        myState.deck = shuffleArray(activeDeckNames.map(n => ({ ...TCG.CardDB.map[n] })));

        for (let i = 0; i < cfg.hand && myState.deck.length > 0; i++) {
            myState.hand.push(myState.deck.pop());
        }

        window.cancelDyeMode();
        renderAll();
        syncStateToOpponent(`盤面を初期化しました（ライフ${cfg.life} / 初手${myState.hand.length}枚 / 山札${myState.deck.length}枚）`);
    };

    function shuffleArray(arr) {
        const copy = [...arr];
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }

    // ===== ステップ処理 =====
    window.doStartStep = function() {
        myState.turn += 1;
        myState.dyedThisTurn = false;

        myState.field.forEach(s => {
            s.rested = false;
            s.summonedThisTurn = false;
        });
        myState.en.forEach(e => { e.rested = false; });

        myState.en.push({ color: '無色', rested: false, sourceCard: '' });

        let drawMsg = '';
        if (myState.turn === 1 && myState.isFirstPlayer) {
            drawMsg = '（先攻1ターン目のためドローなし）';
        } else {
            const res = drawCardInternal();
            drawMsg = res === 'overflow' ? '（手札上限10枚のため墓地送り）' : '＋1ドロー';
        }

        renderAll();
        syncStateToOpponent(`▶ Turn ${myState.turn} スタートステップ実行：全スタンド・無色EN+1${drawMsg}`);
        checkLoseConditions();
    };

    window.doEndStep = function() {
        window.cancelDyeMode();
        syncStateToOpponent(`⏭ Turn ${myState.turn} エンドステップを宣言し、ターンを終了しました。`);
    };

    window.drawCard = function() {
        const res = drawCardInternal();
        renderAll();
        if (res === 'overflow') {
            syncStateToOpponent('手札が上限(10枚)のため、引いたカードは墓地へ送られました。');
        } else if (res === 'ok') {
            syncStateToOpponent(`デッキからカードを1枚引きました。（残山札: ${myState.deck.length}）`);
        }
        checkLoseConditions();
    };

    function drawCardInternal() {
        if (myState.deck.length === 0) return 'empty';
        const drawn = myState.deck.pop();
        if (myState.hand.length >= TCG.CONFIG.RULES.MAX_HAND_SIZE) {
            myState.graveyard.push(drawn);
            return 'overflow';
        }
        myState.hand.push(drawn);
        return 'ok';
    }

    window.shuffleDeck = function() {
        myState.deck = shuffleArray(myState.deck);
        syncStateToOpponent('デッキをシャッフルしました。');
    };

    // ===== ライフ＆勝敗チェック =====
    window.changeLife = function(delta) {
        myState.life = Math.max(0, myState.life + delta);
        renderAll();
        syncStateToOpponent(`ライフを ${delta > 0 ? '+' + delta : delta} 変更（現在: ${myState.life}）`);
        checkLoseConditions();
    };

    function checkLoseConditions() {
        if (myState.life <= 0) {
            addLog('sys', '💀 ライフが0になりました！（敗北条件達成）');
            TCG.BattleNet.send({ type: 'LOG', text: `💀 ${myState.name}のライフが0になりました！` });
        }
        if (myState.deck.length === 0) {
            addLog('sys', '💀 デッキが0枚になりました！（ルール処理により即座に敗北）');
            TCG.BattleNet.send({ type: 'LOG', text: `💀 ${myState.name}のデッキが0枚になりました！` });
        }
    }

    // ===== EN操作 =====
    function toggleEN(index) {
        if (pendingDyeHandIndex !== null) {
            executeDyeEN(index);
            return;
        }
        myState.en[index].rested = !myState.en[index].rested;
        renderAll();
        syncStateToOpponent();
    }

    window.addColorlessEN = function() {
        myState.en.push({ color: '無色', rested: false, sourceCard: '' });
        renderAll();
        syncStateToOpponent('無色ENスロットを1つ追加しました。');
    };

    window.standAllEN = function() {
        myState.en.forEach(e => { e.rested = false; });
        renderAll();
        syncStateToOpponent('ENを全回復しました。');
    };

    function startDyeMode(handIdx) {
        if (myState.dyedThisTurn) {
            alert('ENを染めるのは1ターンに1回までです！');
            return;
        }
        const hasColorless = myState.en.some(e => e.color === '無色');
        if (!hasColorless) {
            alert('染められる「無色ENスロット」がありません！');
            return;
        }
        const card = myState.hand[handIdx];
        if (card.mainColor === '無色') {
            alert('このカードには色コストがないため、ENを染められません。');
            return;
        }
        window.closeModal();
        pendingDyeHandIndex = handIdx;
        document.getElementById('dye-banner-text').textContent = `🎨 「${card.name}」で【${card.mainColor}】に染める無色ENをクリックしてください`;
        document.getElementById('dye-banner').style.display = 'flex';
        renderAll();
    }

    function executeDyeEN(enIndex) {
        const slot = myState.en[enIndex];
        if (slot.color !== '無色') {
            alert('すでに色がついているENは染め直せません。無色ENを選んでください！');
            return;
        }
        const card = myState.hand.splice(pendingDyeHandIndex, 1)[0];
        slot.color = card.mainColor;
        slot.sourceCard = card.name;
        myState.dyedThisTurn = true;
        window.cancelDyeMode();
        renderAll();
        syncStateToOpponent(`🎨 手札の「${card.name}」をENに送り、スロット${enIndex + 1}を【${slot.color}】に染めました！`);
    }

    window.cancelDyeMode = function() {
        pendingDyeHandIndex = null;
        const banner = document.getElementById('dye-banner');
        if (banner) banner.style.display = 'none';
        renderAll();
    };

    function tryAutoPayCost(card) {
        const neededTotal = card.cost;
        const neededColors = {};
        card.colorCosts.forEach(c => { neededColors[c] = (neededColors[c] || 0) + 1; });

        const availableIndices = myState.en
            .map((e, i) => ({ ...e, idx: i }))
            .filter(e => !e.rested);

        if (availableIndices.length < neededTotal) return null;

        const chosen = [];
        for (const [color, count] of Object.entries(neededColors)) {
            const matched = availableIndices.filter(e => e.color === color && !chosen.includes(e.idx));
            if (matched.length < count) return null;
            for (let i = 0; i < count; i++) chosen.push(matched[i].idx);
        }
        const remainNeeded = neededTotal - chosen.length;
        const leftovers = availableIndices
            .filter(e => !chosen.includes(e.idx))
            .sort((a, b) => (a.color === '無色' ? -1 : 1) - (b.color === '無色' ? -1 : 1));

        for (let i = 0; i < remainNeeded; i++) {
            if (!leftovers[i]) return null;
            chosen.push(leftovers[i].idx);
        }
        return chosen;
    }

    // ===== 手札のカード操作 =====
    function openHandModal(handIdx) {
        const card = myState.hand[handIdx];
        const payableIndices = tryAutoPayCost(card);
        const maxField = TCG.CONFIG.RULES.MAX_FIELD_SUMMONS;

        document.getElementById('modal-title').textContent = card.name;
        document.getElementById('modal-sub').textContent =
            `${card.type} ｜ コスト: ${card.cost} (${card.colorRaw || '無色'})` +
            (!card.isSpell ? ` ｜ Pow: ${card.power} / 打点: ${card.damage}` : '');
        document.getElementById('modal-effect').textContent = card.effect || '（効果テキストなし）';

        const actions = document.getElementById('modal-actions');
        actions.innerHTML = '';

        if (!card.isSpell) {
            const fieldFull = myState.field.length >= maxField;
            addModalBtn(
                actions,
                fieldFull ? `🚫 場が上限(${maxField}体)のため出せません` :
                    (payableIndices ? `✨ コスト自動支払いで召喚（EN ${card.cost} 消費）` : `⚠️ EN不足（コスト ${card.cost} / ${card.colorRaw}）`),
                'btn-green',
                () => playCardFromHand(handIdx, true),
                fieldFull || !payableIndices
            );
            addModalBtn(
                actions,
                '🃏 コスト軽減・効果で召喚（EN消費なし）',
                '',
                () => playCardFromHand(handIdx, false),
                fieldFull
            );
        } else {
            addModalBtn(
                actions,
                payableIndices ? `⚡ コスト自動支払いでスペル使用（EN ${card.cost} 消費）` : `⚠️ EN不足（コスト ${card.cost} / ${card.colorRaw}）`,
                'btn-green',
                () => playCardFromHand(handIdx, true),
                !payableIndices
            );
            addModalBtn(actions, '⚡ コスト軽減・効果でスペル使用（EN消費なし）', '', () => playCardFromHand(handIdx, false));
        }

        addModalBtn(actions, `🎨 このカードでENを染める（色: ${card.mainColor}）`, 'btn-warn', () => startDyeMode(handIdx));
        addModalBtn(actions, '🪦 墓地へ捨てる', 'btn-red', () => {
            const c = myState.hand.splice(handIdx, 1)[0];
            myState.graveyard.push(c);
            window.closeModal();
            renderAll();
            syncStateToOpponent(`手札から「${c.name}」を墓地へ送りました。`);
        });
        addModalBtn(actions, '閉じる', 'btn-gray', window.closeModal);

        document.getElementById('modal-backdrop').classList.add('open');
    }

    function playCardFromHand(handIdx, payCost) {
        const card = myState.hand[handIdx];
        if (!card.isSpell && myState.field.length >= TCG.CONFIG.RULES.MAX_FIELD_SUMMONS) {
            alert('自分の場はすでに上限（7体）のためプレイできません！');
            return;
        }
        if (payCost) {
            const indices = tryAutoPayCost(card);
            if (!indices) {
                alert('支払えるENが足りません！');
                return;
            }
            indices.forEach(i => { myState.en[i].rested = true; });
        }

        myState.hand.splice(handIdx, 1);

        if (card.isSpell) {
            myState.graveyard.push(card);
            window.closeModal();
            renderAll();
            syncStateToOpponent(`⚡ スペル「${card.name}」を使用しました！（解決後、墓地へ）`);
        } else {
            myState.field.push({
                ...card,
                rested: false,
                summonedThisTurn: true,
                currentPower: card.power
            });
            window.closeModal();
            renderAll();
            syncStateToOpponent(`✨ サモン「${card.name}」（Pow:${card.power} / 打点:${card.damage}）を召喚しました！`);
        }
    }

    // ===== 場のサモン操作 =====
    function openFieldModal(side, fieldIdx) {
        const list = side === 'me' ? myState.field : (oppState ? oppState.field : []);
        const unit = list[fieldIdx];
        if (!unit) return;

        document.getElementById('modal-title').textContent = unit.name;
        document.getElementById('modal-sub').textContent =
            `${unit.type} ｜ 現在Pow: ${unit.currentPower} (元${unit.power}) ｜ 打点: ${unit.damage} ｜ ${unit.rested ? 'レスト' : 'スタンド'}`;
        document.getElementById('modal-effect').textContent = unit.effect || '（効果テキストなし）';

        const actions = document.getElementById('modal-actions');
        actions.innerHTML = '';

        if (side === 'me') {
            if (!unit.rested) {
                addModalBtn(actions, `⚔️ 相手プレイヤーへ攻撃宣言（打点: ${unit.damage}）`, 'btn-red', () => {
                    unit.rested = true;
                    window.closeModal();
                    renderAll();
                    syncStateToOpponent(`⚔️ 「${unit.name}」で相手プレイヤーへ攻撃宣言！（打点: ${unit.damage}）`);
                    TCG.BattleNet.send({ type: 'DIRECT_ATTACK', attacker: unit.name, damage: unit.damage });
                });
                addModalBtn(actions, '⚔️ 相手サモンへ攻撃（レストにしてログ宣言）', 'btn-warn', () => {
                    unit.rested = true;
                    window.closeModal();
                    renderAll();
                    syncStateToOpponent(`⚔️ 「${unit.name}」（Pow:${unit.currentPower}）が相手サモンへ攻撃宣言！`);
                });
            }
            addModalBtn(actions, unit.rested ? '🔄 スタンド状態に戻す' : '🔄 レスト状態にする', '', () => {
                unit.rested = !unit.rested;
                window.closeModal();
                renderAll();
                syncStateToOpponent(`「${unit.name}」を${unit.rested ? 'レスト' : 'スタンド'}にしました。`);
            });

            const powRow = document.createElement('div');
            powRow.className = 'row-flex';
            [-2000, -1000, 1000, 2000].forEach(diff => {
                const b = document.createElement('button');
                b.className = 'btn-gray btn-sm';
                b.style.flex = '1';
                b.textContent = `Pow ${diff > 0 ? '+' + diff : diff}`;
                b.onclick = () => modifySummonPower(fieldIdx, diff);
                powRow.appendChild(b);
            });
            actions.appendChild(powRow);

            addModalBtn(actions, '💥 破壊する（墓地へ送る）', 'btn-red', () => {
                const dead = myState.field.splice(fieldIdx, 1)[0];
                myState.graveyard.push(dead);
                window.closeModal();
                renderAll();
                syncStateToOpponent(`💥 「${dead.name}」が破壊され墓地へ送られました。`);
            });
            addModalBtn(actions, '✋ 手札に戻す（バウンス）', 'btn-gray', () => {
                const bounced = myState.field.splice(fieldIdx, 1)[0];
                if (myState.hand.length >= TCG.CONFIG.RULES.MAX_HAND_SIZE) {
                    myState.graveyard.push(bounced);
                    syncStateToOpponent(`手札上限(10枚)のため「${bounced.name}」は墓地へ送られました。`);
                } else {
                    myState.hand.push(bounced);
                    syncStateToOpponent(`✋ 「${bounced.name}」を手札に戻しました。`);
                }
                window.closeModal();
                renderAll();
            });
        }
        addModalBtn(actions, '閉じる', 'btn-gray', window.closeModal);
        document.getElementById('modal-backdrop').classList.add('open');
    }

    function modifySummonPower(fieldIdx, diff) {
        const unit = myState.field[fieldIdx];
        if (!unit) return;
        unit.currentPower += diff;

        if (unit.currentPower <= 0) {
            const dead = myState.field.splice(fieldIdx, 1)[0];
            myState.graveyard.push(dead);
            window.closeModal();
            renderAll();
            syncStateToOpponent(`💥 ルール処理：「${dead.name}」はパワー0以下になったため即座に破壊され墓地へ送られました！`);
        } else {
            document.getElementById('modal-sub').textContent =
                `${unit.type} ｜ 現在Pow: ${unit.currentPower} (元${unit.power}) ｜ 打点: ${unit.damage} ｜ ${unit.rested ? 'レスト' : 'スタンド'}`;
            renderAll();
            syncStateToOpponent(`「${unit.name}」のパワー変動（${diff > 0 ? '+' + diff : diff} → 現在 ${unit.currentPower}）`);
        }
    }

    // ===== 墓地確認モーダル =====
    window.openGraveyardModal = function(side) {
        const list = side === 'me' ? myState.graveyard : (oppState ? oppState.graveyard : []);
        document.getElementById('modal-title').textContent = side === 'me' ? `自分の墓地 (${list.length}枚)` : `相手の墓地 (${list.length}枚)`;
        document.getElementById('modal-sub').textContent = side === 'me' ? 'カードをクリックすると手札へ回収できます' : '閲覧のみ';
        document.getElementById('modal-effect').style.display = 'none';

        const actions = document.getElementById('modal-actions');
        actions.innerHTML = '';

        if (list.length === 0) {
            actions.innerHTML = '<p style="color:#9ca3af; text-align:center;">墓地にカードはありません</p>';
        } else {
            list.forEach((c, idx) => {
                const label = `${c.name}（${c.type} / コスト${c.cost}）`;
                addModalBtn(actions, label, 'btn-gray', () => {
                    if (side !== 'me') return;
                    if (confirm(`「${c.name}」を墓地から手札へ回収しますか？`)) {
                        const card = myState.graveyard.splice(idx, 1)[0];
                        if (myState.hand.length >= TCG.CONFIG.RULES.MAX_HAND_SIZE) {
                            alert('手札上限（10枚）のため回収できません！');
                            myState.graveyard.splice(idx, 0, card);
                        } else {
                            myState.hand.push(card);
                            window.closeModal();
                            renderAll();
                            syncStateToOpponent(`墓地から「${card.name}」を手札へ回収しました。`);
                        }
                    }
                });
            });
        }
        addModalBtn(actions, '閉じる', '', window.closeModal);
        document.getElementById('modal-backdrop').classList.add('open');
    };

    // ===== バースト宣言・コイントス・チャット =====
    window.declareBurst = function() {
        const type = prompt('発動するバースト種類を入力してください（AB / LB / CB など）', 'AB');
        if (!type) return;
        const msg = `💥 【バースト：${type}】発動を宣言しました！`;
        addLog('me', msg);
        TCG.BattleNet.send({ type: 'LOG', text: `${myState.name}: ${msg}` });
    };

    window.coinToss = function() {
        const hostFirst = Math.random() < 0.5;
        const myIsFirst = (TCG.BattleNet.role === 'guest') ? !hostFirst : hostFirst;
        myState.isFirstPlayer = myIsFirst;
        const text = `🪙 先攻・後攻決定：${myState.name} は【${myIsFirst ? '先攻' : '後攻'}】です！`;
        addLog('sys', text);
        TCG.BattleNet.send({ type: 'COIN_RESULT', senderIsFirst: myIsFirst, senderName: myState.name });
        renderAll();
    };

    window.sendChat = function() {
        const input = document.getElementById('chatInput');
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        addLog('me', `${myState.name}: ${text}`);
        TCG.BattleNet.send({ type: 'LOG', text: `${myState.name}: ${text}` });
    };

    // ===== 通信送受信 =====
    function getPublicState() {
        return {
            name: myState.name,
            life: myState.life,
            deckCount: myState.deck.length,
            handCount: myState.hand.length,
            field: myState.field,
            en: myState.en,
            graveyard: myState.graveyard,
            turn: myState.turn,
            isFirstPlayer: myState.isFirstPlayer
        };
    }

    function syncStateToOpponent(logText = '') {
        if (logText) addLog('me', logText);
        TCG.BattleNet.send({
            type: 'SYNC_STATE',
            state: getPublicState(),
            logText: logText ? `${myState.name}: ${logText}` : ''
        });
    }

    function handleIncomingMessage(msg) {
        if (msg.type === 'SYNC_STATE') {
            oppState = msg.state;
            if (msg.logText) addLog('opp', msg.logText);
            renderOpponent();
        } else if (msg.type === 'LOG') {
            addLog('opp', msg.text);
        } else if (msg.type === 'DIRECT_ATTACK') {
            pendingDamageAmount = msg.damage;
            document.getElementById('damage-alert-text').textContent =
                `⚔️ 相手の「${msg.attacker}」から直接攻撃！（打点: ${msg.damage}）バースト等の処理後に適用してください`;
            document.getElementById('btnApplyDamage').onclick = () => {
                window.changeLife(-pendingDamageAmount);
                window.dismissDamageAlert();
            };
            document.getElementById('damage-alert').style.display = 'flex';
        } else if (msg.type === 'COIN_RESULT') {
            myState.isFirstPlayer = !msg.senderIsFirst;
            addLog('sys', `🪙 先攻・後攻決定：あなたは【${myState.isFirstPlayer ? '先攻' : '後攻'}】です！（${msg.senderName}が${msg.senderIsFirst ? '先攻' : '後攻'}）`);
            renderAll();
        }
    }

    window.dismissDamageAlert = function() {
        document.getElementById('damage-alert').style.display = 'none';
    };

    // ===== 描画処理 =====
    function renderAll() {
        document.getElementById('my-name-label').textContent = myState.name + (myState.isFirstPlayer ? '（先攻）' : '');
        document.getElementById('my-turn-info').textContent = `Turn ${myState.turn}`;
        document.getElementById('my-life').textContent = myState.life;
        document.getElementById('my-deck-count').textContent = myState.deck.length;
        document.getElementById('my-hand-count').textContent = myState.hand.length;
        document.getElementById('my-grave-count').textContent = myState.graveyard.length;
        document.getElementById('my-field-count').textContent = `${myState.field.length} / 7`;
        document.getElementById('dye-status-text').textContent = myState.dyedThisTurn ? '今ターンのEN染め：使用済' : '今ターンのEN染め：未使用';

        const fieldGrid = document.getElementById('my-field-grid');
        fieldGrid.innerHTML = '';
        myState.field.forEach((u, idx) => {
            fieldGrid.appendChild(createBoardCardEl(u, () => openFieldModal('me', idx)));
        });

        const enContainer = document.getElementById('my-en-slots');
        enContainer.innerHTML = '';
        const standEnCount = myState.en.filter(e => !e.rested).length;
        document.getElementById('my-en-summary').textContent = `残 ${standEnCount} / 計 ${myState.en.length}`;
        myState.en.forEach((slot, idx) => {
            const el = document.createElement('div');
            el.className = `en-slot en-${slot.color} ${slot.rested ? 'rested' : ''} ${(pendingDyeHandIndex !== null && slot.color === '無色') ? 'dye-target' : ''}`;
            el.textContent = slot.color === '無色' ? '無' : slot.color;
            el.title = slot.sourceCard ? `${slot.color}EN (元カード: ${slot.sourceCard})` : `${slot.color}EN`;
            el.onclick = () => toggleEN(idx);
            enContainer.appendChild(el);
        });

        const handList = document.getElementById('my-hand-list');
        handList.innerHTML = '';
        myState.hand.forEach((c, idx) => {
            const div = document.createElement('div');
            div.className = `hand-card c-${c.mainColor}`;
            div.onclick = () => openHandModal(idx);
            div.innerHTML = `
                <div class="hand-cost-row">
                    <span class="cost-badge">${c.cost} ${TCG.escapeHtml(c.colorRaw)}</span>
                    <span style="color:#9ca3af;">${c.isSpell ? 'スペル' : 'サモン'}</span>
                </div>
                <div class="card-title" style="margin-top:2px;">${TCG.escapeHtml(c.name)}</div>
                ${!c.isSpell ? `<div class="card-stats-mini"><span class="pow-val">P:${c.power}</span><span class="dmg-val">打:${c.damage}</span></div>` : '<div class="card-meta">魔法・効果</div>'}
            `;
            handList.appendChild(div);
        });

        renderOpponent();
    }

    function renderOpponent() {
        if (!oppState) return;
        document.getElementById('opp-name').textContent = oppState.name + (oppState.isFirstPlayer ? '（先攻）' : '');
        document.getElementById('opp-turn-badge').textContent = `Turn ${oppState.turn}`;
        document.getElementById('opp-life').textContent = oppState.life;
        document.getElementById('opp-deck-count').textContent = oppState.deckCount;
        document.getElementById('opp-hand-count').textContent = oppState.handCount;
        document.getElementById('opp-grave-count').textContent = oppState.graveyard.length;
        document.getElementById('opp-field-count').textContent = `${oppState.field.length} / 7`;

        const oppField = document.getElementById('opp-field-grid');
        oppField.innerHTML = '';
        oppState.field.forEach((u, idx) => {
            oppField.appendChild(createBoardCardEl(u, () => openFieldModal('opp', idx)));
        });

        const oppEn = document.getElementById('opp-en-slots');
        oppEn.innerHTML = '';
        const standCount = oppState.en.filter(e => !e.rested).length;
        document.getElementById('opp-en-summary').textContent = `残 ${standCount} / 計 ${oppState.en.length}`;
        oppState.en.forEach(slot => {
            const el = document.createElement('div');
            el.className = `en-slot en-${slot.color} ${slot.rested ? 'rested' : ''}`;
            el.textContent = slot.color === '無色' ? '無' : slot.color;
            oppEn.appendChild(el);
        });
    }

    function createBoardCardEl(u, onClick) {
        const div = document.createElement('div');
        div.className = `board-card c-${u.mainColor} ${u.rested ? 'rested' : ''} ${u.summonedThisTurn ? 'sick' : ''}`;
        div.onclick = onClick;
        div.innerHTML = `
            <div>
                <div class="card-title">${TCG.escapeHtml(u.name)}</div>
                <div class="card-meta">${TCG.escapeHtml(u.type)}</div>
            </div>
            <div class="card-stats-mini">
                <span class="pow-val">P:${u.currentPower}</span>
                <span class="dmg-val">打:${u.damage}</span>
            </div>
        `;
        return div;
    }

    // ===== ユーティリティ =====
    function addModalBtn(parent, text, cls, onClick, disabled = false) {
        const b = document.createElement('button');
        if (cls) b.className = cls;
        b.textContent = text;
        b.disabled = disabled;
        b.onclick = onClick;
        parent.appendChild(b);
    }

    window.closeModal = function() {
        document.getElementById('modal-backdrop').classList.remove('open');
        document.getElementById('modal-effect').style.display = 'block';
    };

    function addLog(kind, text) {
        const list = document.getElementById('log-list');
        const div = document.createElement('div');
        div.className = `log-entry ${kind}`;
        const time = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
        div.textContent = `[${time}] ${text}`;
        list.appendChild(div);
        list.scrollTop = list.scrollHeight;
    }

    function setConnBadge(text, cls) {
        const el = document.getElementById('connection-status');
        el.textContent = text;
        el.className = 'status-badge ' + cls;
    }

    function updateLobbyMsg(text) {
        document.getElementById('lobby-msg').textContent = text;
    }

    initBattleApp();
})();
