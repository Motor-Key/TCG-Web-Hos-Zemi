// ==========================================
// 対戦盤面・準備部屋・先攻後攻自動進行・ステップ自動送り・自動EN染め（v6.4）
// ==========================================
(function() {
    let activeDeckNames = [];
    let activeDeckLabel = '未選択';
    let currentView = 'lobby'; // 'lobby' | 'room' | 'battle'

    // 準備部屋の状態
    let roomState = {
        ruleMode: 'normal',       // 'normal' | 'simple'
        firstOrderMode: 'random', // 'random' | 'host' | 'guest'
        stepPauseMode: 'effects', // 'auto' | 'effects' | 'always'
        myReady: false,
        oppConnected: false,
        oppName: '',
        oppDeckName: '',
        oppDeckCount: 0,
        oppReady: false,
        matchLaunching: false
    };

    // バトル盤面の状態
    let myState = createInitialState();
    let oppState = null;
    let matchEnded = false;

    // ターン・ステップ進行状態
    let isMyTurn = true;
    let currentStep = 'main';        // 'start' | 'main' | 'end'
    let stepPauseMode = 'effects';   // 'auto' | 'effects' | 'always'
    let waitingStartConfirm = false;
    let waitingEndConfirm = false;
    let freeControlMode = false;     // true: 非ターンプレイヤー時のロックを解除（効果割り込み用）
    let oppStepInfo = { step: 'main', waiting: false, turn: 0, note: '' };

    // EN染めアニメーション管理
    let lastDyedEnIndex = -1;
    let dyeAnimTimer = null;

    // 通知・UI状態
    let pendingDamageAmount = 0;
    let bannerTimer = null;
    let toastTimer = null;

    // サイドバー＆ログ折りたたみ状態
    let isLogCollapsed = false;
    let isSidebarCollapsed = false;
    let unreadLogCount = 0;

    // 開始時／終了時効果テキストの検出パターン
    const START_EFFECT_RE = /ターンの?初めに?|ターン開始時|スタートステップ/;
    const END_EFFECT_RE = /ターンの?終わりに?|ターン終了時|エンドステップ/;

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

    // ===== 通信イベントの接続 =====
    TCG.BattleNet.onStatusChange = (text, cls) => setConnBadge(text, cls);
    TCG.BattleNet.onLog = (kind, text) => {
        if (currentView === 'battle') addLog(kind, text);
        addRoomChat(kind, text);
    };
    TCG.BattleNet.onConnected = () => {
        roomState.oppConnected = true;
        roomState.matchLaunching = false;
        sendRoomHello();
        renderRoomView();
    };
    TCG.BattleNet.onDisconnected = () => {
        roomState.oppConnected = false;
        roomState.oppReady = false;
        roomState.oppName = '';
        roomState.oppDeckName = '';
        roomState.oppDeckCount = 0;
        roomState.matchLaunching = false;
        if (currentView === 'room') {
            roomState.myReady = false;
            renderRoomView();
        }
        if (TCG.BattleNet.role === 'guest' && currentView !== 'lobby') {
            addRoomChat('sys', 'ホストとの接続が切れました。退室して入り直してください。');
        }
    };
    TCG.BattleNet.onMessage = (msg) => handleIncomingMessage(msg);

    // ===== 画面切り替え =====
    function switchScreen(viewName) {
        currentView = viewName;
        document.getElementById('lobby-screen').style.display = (viewName === 'lobby') ? 'block' : 'none';
        document.getElementById('room-screen').style.display = (viewName === 'room') ? 'block' : 'none';
        document.getElementById('battle-screen').style.display = (viewName === 'battle') ? 'flex' : 'none';
        window.scrollTo({ top: 0 });
    }

    // ===== 初期化：カードDB＆保存デッキ一覧の読み込み =====
    async function initBattleApp() {
        TCG.DeckStorage.init();
        const infoEl = document.getElementById('deck-load-info');

        try {
            await TCG.CardDB.loadCards();
            refreshDeckSelects();

            const activeDeck = TCG.DeckStorage.getActiveDeck();
            const validCount = activeDeck.cards.filter(n => TCG.CardDB.map[n]).length;
            if (validCount > 0) {
                infoEl.innerHTML = `✅ カードDB <strong>${TCG.CardDB.list.length}種</strong> 読込完了 ／ 選択中「<strong>${TCG.escapeHtml(activeDeck.name)}</strong>」: <strong>${validCount}枚</strong>`;
            } else {
                infoEl.innerHTML = `⚠️ カードDB <strong>${TCG.CardDB.list.length}種</strong> 読込完了（選択中デッキが空です。「コード読込」か「仮デッキ生成」が使えます）`;
            }
        } catch (err) {
            console.error(err);
            infoEl.innerHTML = '<span style="color:#f87171;">❌ カードデータの読み込みに失敗しました。ネット接続を確認して再読み込みしてください。</span>';
        }
    }

    function refreshDeckSelects() {
        const decks = TCG.DeckStorage.getAllDecks();
        const active = TCG.DeckStorage.getActiveDeck();

        ['lobbyDeckSelect', 'roomDeckSelect'].forEach(selId => {
            const select = document.getElementById(selId);
            if (!select) return;
            select.innerHTML = '';
            decks.forEach(d => {
                const validCount = d.cards.filter(n => TCG.CardDB.map[n]).length;
                const opt = document.createElement('option');
                opt.value = d.id;
                opt.textContent = `${d.name} (${validCount}枚)`;
                if (d.id === active.id) opt.selected = true;
                select.appendChild(opt);
            });
        });

        applySelectedDeck(true);
    }

    window.onDeckSelectChange = function(source) {
        const selectId = source === 'room' ? 'roomDeckSelect' : 'lobbyDeckSelect';
        const select = document.getElementById(selectId);
        if (!select) return;
        TCG.DeckStorage.setActiveDeck(select.value);

        const otherId = source === 'room' ? 'lobbyDeckSelect' : 'roomDeckSelect';
        const other = document.getElementById(otherId);
        if (other) other.value = select.value;

        applySelectedDeck(source === 'lobby');

        if (currentView === 'room') {
            roomState.myReady = false;
            sendRoomUpdate();
            renderRoomView();
        }
    };

    function applySelectedDeck(autoAdjustRule) {
        const active = TCG.DeckStorage.getActiveDeck();
        activeDeckNames = active.cards.filter(n => TCG.CardDB.map[n]);
        activeDeckLabel = active.name;

        if (autoAdjustRule) {
            const ruleSelect = document.getElementById('ruleMode');
            if (ruleSelect) {
                if (activeDeckNames.length === TCG.CONFIG.RULES.SIMPLE_DECK_CARDS) {
                    ruleSelect.value = 'simple';
                } else if (activeDeckNames.length === TCG.CONFIG.RULES.MAX_DECK_CARDS) {
                    ruleSelect.value = 'normal';
                }
            }
        }

        const infoEl = document.getElementById('deck-load-info');
        if (infoEl && TCG.CardDB.loaded) {
            infoEl.innerHTML = `✅ カードDB <strong>${TCG.CardDB.list.length}種</strong> ／ 選択中「<strong>${TCG.escapeHtml(activeDeckLabel)}</strong>」: <strong>${activeDeckNames.length}枚</strong>`;
        }
    }

    window.importDeckCodeInBattle = function() {
        const code = prompt('デッキコード（TCGDECK1:...）を貼り付けてください');
        if (code === null || !code.trim()) return;
        const res = TCG.DeckStorage.importDeckCode(code);
        if (!res.ok) {
            alert(res.message);
            return;
        }
        refreshDeckSelects();
        if (currentView === 'room') {
            roomState.myReady = false;
            sendRoomUpdate();
            renderRoomView();
        }
        alert(`デッキ「${res.deck.name}」（${res.deck.cards.length}枚）を読み込み、選択状態にしました！`);
    };

    window.generateSampleDeck = function() {
        if (TCG.CardDB.list.length === 0) {
            alert('カードデータがまだ読み込まれていません。');
            return;
        }
        const mode = (currentView === 'room') ? roomState.ruleMode : document.getElementById('ruleMode').value;
        const targetCount = mode === 'simple'
            ? TCG.CONFIG.RULES.SIMPLE_DECK_CARDS
            : TCG.CONFIG.RULES.MAX_DECK_CARDS;

        activeDeckNames = [];
        let idx = 0;
        while (activeDeckNames.length < targetCount) {
            const card = TCG.CardDB.list[idx % TCG.CardDB.list.length];
            activeDeckNames.push(card.name);
            idx++;
        }
        activeDeckLabel = 'テスト用仮デッキ';

        document.getElementById('deck-load-info').innerHTML = `🧪 テスト用仮デッキ（<strong>${activeDeckNames.length}枚</strong>）をセットしました！`;

        if (currentView === 'room') {
            roomState.myReady = false;
            sendRoomUpdate();
            renderRoomView();
        }
    };

    // ===== 1人回し開始（先攻後攻自動決定＋開幕シーケンス） =====
    window.startSoloMode = function() {
        if (!ensureDeckReady()) return;
        TCG.BattleNet.disconnect();
        TCG.BattleNet.mode = 'solo';

        const ruleMode = document.getElementById('ruleMode').value;
        const orderMode = document.getElementById('soloOrderMode').value;
        const soloStepMode = document.getElementById('soloStepMode')?.value || 'effects';
        let isFirst = true;
        if (orderMode === 'random') {
            isFirst = Math.random() < 0.5;
        } else {
            isFirst = (orderMode === 'first');
        }

        document.getElementById('opponent-area').style.display = 'none';
        document.getElementById('btnSurrender').style.display = 'none';
        document.getElementById('btnTurnLock').style.display = 'none';
        document.getElementById('btnBackToRoom').textContent = '🏠 ロビーへ';
        document.getElementById('room-label').textContent = 'SOLO';
        setConnBadge('1人回しモード', 'solo');

        launchMatch({
            ruleMode: ruleMode,
            myIsFirst: isFirst,
            stepMode: soloStepMode,
            isSolo: true
        });
    };

    // ===== オンライン準備部屋の作成・参加 =====
    window.startRoom = function(role) {
        const pass = document.getElementById('roomPassphrase').value.trim();
        if (!pass) {
            alert('合言葉を入力してください！');
            return;
        }
        document.getElementById('btnHost').disabled = true;
        document.getElementById('btnJoin').disabled = true;
        updateLobbyMsg(role === 'host' ? `準備部屋「${pass}」を作成中...` : `準備部屋「${pass}」へ接続中...`);

        roomState = {
            ruleMode: document.getElementById('ruleMode').value,
            firstOrderMode: 'random',
            stepPauseMode: 'effects',
            myReady: false,
            oppConnected: false,
            oppName: '',
            oppDeckName: '',
            oppDeckCount: 0,
            oppReady: false,
            matchLaunching: false
        };

        TCG.BattleNet.connectPeerJS(
            role,
            pass,
            (isHost) => {
                document.getElementById('btnHost').disabled = false;
                document.getElementById('btnJoin').disabled = false;
                updateLobbyMsg('');
                enterRoomScreen(pass, isHost);
            },
            (errMsg) => {
                updateLobbyMsg('❌ ' + errMsg);
                document.getElementById('btnHost').disabled = false;
                document.getElementById('btnJoin').disabled = false;
            }
        );
    };

    function enterRoomScreen(pass, isHost) {
        document.getElementById('room-pass-display').textContent = pass;
        document.getElementById('room-chat-log').innerHTML = '';

        document.getElementById('roomRuleMode').disabled = !isHost;
        document.getElementById('roomOrderMode').disabled = !isHost;
        document.getElementById('roomStepMode').disabled = !isHost;
        document.getElementById('room-settings-note').textContent = isHost
            ? '（変更すると相手にも自動同期）'
            : '（ホスト側で設定されます）';

        switchScreen('room');
        renderRoomView();

        if (isHost) {
            addRoomChat('sys', `合言葉「${pass}」で準備部屋を作成しました。相手の参加を待っています...`);
        } else {
            addRoomChat('sys', `合言葉「${pass}」の準備部屋に参加しました！`);
        }
    }

    function stepModeLabel(mode) {
        if (mode === 'auto') return '自動送り（ノンストップ）';
        if (mode === 'always') return '毎回停止';
        return '効果時のみ停止';
    }

    function renderRoomView() {
        const isHost = TCG.BattleNet.role === 'host';
        const myName = document.getElementById('playerName').value.trim() || 'プレイヤー';

        document.getElementById('room-me-role').textContent = isHost ? 'ホスト（自分）' : 'ゲスト（自分）';
        document.getElementById('room-me-name').textContent = myName;
        document.getElementById('room-me-deck').textContent = `使用デッキ: ${activeDeckLabel}（${activeDeckNames.length}枚）`;
        const meReadyEl = document.getElementById('room-me-ready');
        meReadyEl.textContent = roomState.myReady ? 'READY!' : '準備中';
        meReadyEl.className = 'ready-badge ' + (roomState.myReady ? 'ready' : 'waiting');
        document.getElementById('room-card-me').classList.toggle('is-ready', roomState.myReady);

        document.getElementById('room-opp-role').textContent = isHost ? 'ゲスト（相手）' : 'ホスト（相手）';
        const oppReadyEl = document.getElementById('room-opp-ready');
        if (roomState.oppConnected) {
            document.getElementById('room-opp-name').textContent = roomState.oppName || '対戦相手';
            document.getElementById('room-opp-deck').textContent = `使用デッキ: ${roomState.oppDeckName || '未選択'}（${roomState.oppDeckCount}枚）`;
            oppReadyEl.textContent = roomState.oppReady ? 'READY!' : '準備中';
            oppReadyEl.className = 'ready-badge ' + (roomState.oppReady ? 'ready' : 'waiting');
            document.getElementById('room-card-opp').classList.toggle('is-ready', roomState.oppReady);
        } else {
            document.getElementById('room-opp-name').textContent = '対戦相手を待っています...';
            document.getElementById('room-opp-deck').textContent = '同じ合言葉で「参加」すると合流します';
            oppReadyEl.textContent = '未接続';
            oppReadyEl.className = 'ready-badge offline';
            document.getElementById('room-card-opp').classList.remove('is-ready');
        }

        document.getElementById('roomRuleMode').value = roomState.ruleMode;
        document.getElementById('roomOrderMode').value = roomState.firstOrderMode;
        document.getElementById('roomStepMode').value = roomState.stepPauseMode;

        const requiredCount = roomState.ruleMode === 'simple'
            ? TCG.CONFIG.RULES.SIMPLE_DECK_CARDS
            : TCG.CONFIG.RULES.MAX_DECK_CARDS;
        const warnEl = document.getElementById('room-deck-warning');
        if (activeDeckNames.length === 0) {
            warnEl.textContent = '⚠️ デッキが空です。デッキを選択するか「仮デッキ」を押してください。';
        } else if (activeDeckNames.length !== requiredCount) {
            warnEl.textContent = `ℹ️ 推奨枚数は${requiredCount}枚です（選択中: ${activeDeckNames.length}枚／このまま開始も可）。`;
        } else {
            warnEl.textContent = '';
        }

        const btnReady = document.getElementById('btnToggleReady');
        if (roomState.myReady) {
            btnReady.textContent = '⏳ 準備完了を解除する';
            btnReady.className = 'btn-warn room-ready-btn';
        } else {
            btnReady.textContent = '✅ 準備完了にする';
            btnReady.className = 'btn-green room-ready-btn';
        }

        const hintEl = document.getElementById('room-start-hint');
        if (!roomState.oppConnected) {
            hintEl.textContent = '相手の入室を待っています（先に準備完了にしておくこともできます）。';
        } else if (roomState.myReady && roomState.oppReady) {
            hintEl.textContent = '⚔️ 両プレイヤー準備完了！先攻・後攻を決定して対戦を開始します...';
        } else if (roomState.myReady) {
            hintEl.textContent = '相手の「準備完了」を待っています...';
        } else if (roomState.oppReady) {
            hintEl.textContent = '相手は準備完了です！「準備完了にする」を押すと自動で対戦が始まります。';
        } else {
            hintEl.textContent = '両プレイヤーが「準備完了」になると、先攻・後攻を自動決定して対戦が始まります。';
        }
    }

    window.toggleMyReady = function() {
        if (!roomState.myReady) {
            if (!ensureDeckReady()) return;
        }
        roomState.myReady = !roomState.myReady;
        sendRoomUpdate();
        renderRoomView();
        checkAutoStartMatch();
    };

    window.onHostSettingsChange = function() {
        if (TCG.BattleNet.role !== 'host') return;
        roomState.ruleMode = document.getElementById('roomRuleMode').value;
        roomState.firstOrderMode = document.getElementById('roomOrderMode').value;
        roomState.stepPauseMode = document.getElementById('roomStepMode').value;
        roomState.myReady = false;
        roomState.oppReady = false;

        TCG.BattleNet.send({
            type: 'ROOM_SETTINGS',
            ruleMode: roomState.ruleMode,
            firstOrderMode: roomState.firstOrderMode,
            stepPauseMode: roomState.stepPauseMode
        });
        const ruleLabel = roomState.ruleMode === 'simple' ? '簡易テスト(20枚/ライフ10)' : '通常(40枚/ライフ20)';
        const orderLabel = roomState.firstOrderMode === 'random' ? '自動ランダム' : (roomState.firstOrderMode === 'host' ? 'ホスト先攻' : 'ゲスト先攻');
        addRoomChat('sys', `ルール変更：${ruleLabel} ／ 先攻: ${orderLabel} ／ ステップ: ${stepModeLabel(roomState.stepPauseMode)}`);
        renderRoomView();
    };

    function sendRoomHello() {
        const myName = document.getElementById('playerName').value.trim() || 'プレイヤー';
        const payload = {
            type: 'ROOM_HELLO',
            name: myName,
            deckName: activeDeckLabel,
            deckCount: activeDeckNames.length,
            ready: roomState.myReady
        };
        if (TCG.BattleNet.role === 'host') {
            payload.ruleMode = roomState.ruleMode;
            payload.firstOrderMode = roomState.firstOrderMode;
            payload.stepPauseMode = roomState.stepPauseMode;
        }
        TCG.BattleNet.send(payload);
    }

    function sendRoomUpdate() {
        const myName = document.getElementById('playerName').value.trim() || 'プレイヤー';
        TCG.BattleNet.send({
            type: 'ROOM_UPDATE',
            name: myName,
            deckName: activeDeckLabel,
            deckCount: activeDeckNames.length,
            ready: roomState.myReady
        });
    }

    function checkAutoStartMatch() {
        if (TCG.BattleNet.role !== 'host') return;
        if (!roomState.oppConnected || !roomState.myReady || !roomState.oppReady) return;
        if (roomState.matchLaunching) return;

        roomState.matchLaunching = true;
        let hostIsFirst = true;
        if (roomState.firstOrderMode === 'random') {
            hostIsFirst = Math.random() < 0.5;
        } else {
            hostIsFirst = (roomState.firstOrderMode === 'host');
        }

        const payload = {
            type: 'START_MATCH',
            ruleMode: roomState.ruleMode,
            firstOrderMode: roomState.firstOrderMode,
            stepPauseMode: roomState.stepPauseMode,
            hostIsFirst: hostIsFirst
        };

        TCG.BattleNet.send(payload);
        addRoomChat('sys', `⚔️ 対戦開始！先攻は【${hostIsFirst ? 'ホスト' : 'ゲスト'}】に決定しました！`);

        setTimeout(() => {
            launchMatch({
                ruleMode: payload.ruleMode,
                myIsFirst: hostIsFirst,
                stepMode: payload.stepPauseMode,
                isSolo: false
            });
        }, 350);
    }

    window.copyRoomPassphrase = async function() {
        const pass = TCG.BattleNet.roomName;
        if (!pass) return;
        try {
            await navigator.clipboard.writeText(pass);
            addRoomChat('sys', `合言葉「${pass}」をコピーしました。`);
        } catch (e) {
            alert(`合言葉: ${pass}`);
        }
    };

    window.sendRoomChat = function() {
        const input = document.getElementById('roomChatInput');
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        const myName = document.getElementById('playerName').value.trim() || 'プレイヤー';
        addRoomChat('me', `${myName}: ${text}`);
        TCG.BattleNet.send({ type: 'ROOM_CHAT', text: `${myName}: ${text}` });
    };

    function addRoomChat(kind, text) {
        const list = document.getElementById('room-chat-log');
        if (!list) return;
        const div = document.createElement('div');
        div.className = `log-entry ${kind}`;
        const time = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
        div.textContent = `[${time}] ${text}`;
        list.appendChild(div);
        list.scrollTop = list.scrollHeight;
    }

    window.leaveRoom = function() {
        if (!confirm('準備部屋から退室して接続を終了しますか？')) return;
        TCG.BattleNet.disconnect();
        setConnBadge('待機中', '');
        switchScreen('lobby');
    };

    // ===== 試合開始・開幕シーケンス =====
    function launchMatch({ ruleMode, myIsFirst, stepMode, isSolo }) {
        matchEnded = false;
        roomState.matchLaunching = false;
        roomState.myReady = false;
        roomState.oppReady = false;

        stepPauseMode = stepMode || 'effects';
        roomState.stepPauseMode = stepPauseMode;
        waitingStartConfirm = false;
        waitingEndConfirm = false;
        freeControlMode = false;
        lastDyedEnIndex = -1;

        closeResultModal();
        dismissDamageAlert();
        resetCardPreview();
        resetUnreadLogs();

        const cfg = (ruleMode === 'simple') ? TCG.CONFIG.RULES.SIMPLE : TCG.CONFIG.RULES.NORMAL;

        if (!isSolo) {
            document.getElementById('opponent-area').style.display = 'flex';
            document.getElementById('btnSurrender').style.display = 'inline-block';
            document.getElementById('btnTurnLock').style.display = 'inline-block';
            document.getElementById('btnBackToRoom').textContent = '🏠 準備部屋へ';
            document.getElementById('room-label').textContent = `合言葉: ${TCG.BattleNet.roomName}`;
        }

        document.getElementById('log-list').innerHTML = '';
        oppState = null;

        myState = createInitialState();
        myState.name = document.getElementById('playerName').value.trim() || 'プレイヤー';
        myState.life = cfg.life;
        myState.isFirstPlayer = myIsFirst;
        myState.deck = shuffleArray(activeDeckNames.map(n => ({ ...TCG.CardDB.map[n] })));

        for (let i = 0; i < cfg.hand && myState.deck.length > 0; i++) {
            myState.hand.push(myState.deck.pop());
        }

        isMyTurn = isSolo ? true : myIsFirst;
        currentStep = 'main';
        oppStepInfo = { step: 'main', waiting: false, turn: myIsFirst ? 0 : 1, note: '' };

        switchScreen('battle');

        const ruleLabel = (ruleMode === 'simple') ? '簡易テストルール' : '通常ルール';
        addLog('sys', `⚔️ 対戦開始！（${ruleLabel} ／ ステップ確認: ${stepModeLabel(stepPauseMode)} ／ あなたは【${myIsFirst ? '先攻' : '後攻'}】）`);
        addLog('me', `初期セットアップ完了（ライフ${cfg.life} / 初手${myState.hand.length}枚 / 山札${myState.deck.length}枚）`);

        if (isSolo || myIsFirst) {
            myState.turn = 1;
            myState.dyedThisTurn = false;
            myState.en.push({ color: '無色', rested: false, sourceCard: '' });
            if (myIsFirst) {
                addLog('sys', '▶ 【先攻 Turn 1】スタートステップ自動実行：無色EN+1（先攻1ターン目のためドローなし）→ メインステップ開始！');
            } else {
                const res = drawCardInternal();
                const dText = res === 'overflow' ? '（手札上限10枚のため墓地送り）' : '＋1ドロー';
                addLog('sys', `▶ 【後攻 Turn 1】スタートステップ自動実行：無色EN+1${dText} → メインステップ開始！`);
            }
        } else {
            addLog('sys', '⏳ 【後攻】先攻プレイヤーの Turn 1 終了を待っています...');
        }

        renderAll();
        if (!isSolo) {
            syncStateToOpponent();
        }

        showMatchBanner(myIsFirst, ruleLabel);
    }

    function showMatchBanner(myIsFirst, ruleLabel) {
        const overlay = document.getElementById('match-banner');
        document.getElementById('match-banner-sub').textContent = `DUEL START — ${ruleLabel}`;
        document.getElementById('match-banner-main').textContent = myIsFirst
            ? '🪙 あなたは【先攻】です！'
            : '🪙 あなたは【後攻】です！';
        document.getElementById('match-banner-detail').textContent = myIsFirst
            ? '初手ドロー ＆ 先攻1ターン目の無色ENチャージを自動完了しました。メインステップから開始します。'
            : (TCG.BattleNet.mode === 'solo'
                ? '1人回しのため後攻Turn 1のENチャージ＆ドローを完了しました。メインステップから開始します。'
                : '初手ドローを自動完了しました。先攻プレイヤーのターンから始まります。');

        overlay.classList.add('open');
        if (bannerTimer) clearTimeout(bannerTimer);
        bannerTimer = setTimeout(() => {
            overlay.classList.remove('open');
        }, 2000);
    }

    function showTurnToast(isMine, turnNum) {
        const el = document.getElementById('turn-toast');
        if (!el) return;
        document.getElementById('turn-toast-main').textContent = isMine ? 'YOUR TURN' : 'OPPONENT TURN';
        document.getElementById('turn-toast-sub').textContent = isMine ? `Turn ${turnNum}` : `相手の手番`;
        el.className = 'turn-toast' + (isMine ? '' : ' opp');
        // アニメーション再トリガー
        void el.offsetWidth;
        el.classList.add('open');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.classList.remove('open');
        }, 1400);
    }

    // ===== ステップ確認＆エンド→スタート自動送り =====
    function findTimingCardsOnFields(regex) {
        const hits = [];
        myState.field.forEach(u => {
            if (u.effect && regex.test(u.effect)) {
                const label = `${u.name}(自分)`;
                if (!hits.includes(label)) hits.push(label);
            }
        });
        if (oppState && Array.isArray(oppState.field)) {
            oppState.field.forEach(u => {
                if (u.effect && regex.test(u.effect)) {
                    const label = `${u.name}(相手)`;
                    if (!hits.includes(label)) hits.push(label);
                }
            });
        }
        return hits;
    }

    function shouldPauseForStep(regex) {
        if (stepPauseMode === 'always') return { pause: true, hits: findTimingCardsOnFields(regex) };
        if (stepPauseMode === 'effects') {
            const hits = findTimingCardsOnFields(regex);
            return { pause: hits.length > 0, hits };
        }
        return { pause: false, hits: [] };
    }

    window.onBattleStepModeChange = function() {
        const sel = document.getElementById('battleStepMode');
        if (!sel) return;
        stepPauseMode = sel.value;
        roomState.stepPauseMode = stepPauseMode;
        const msg = `ステップ確認モードを「${stepModeLabel(stepPauseMode)}」に変更しました。`;
        addLog('sys', msg);
        if (TCG.BattleNet.isConnected()) {
            TCG.BattleNet.send({ type: 'STEP_MODE_CHANGE', stepPauseMode: stepPauseMode, by: myState.name });
        }
    };

    window.toggleFreeControl = function() {
        freeControlMode = !freeControlMode;
        renderStepUI();
        if (freeControlMode) {
            addLog('sys', '🔓 自由操作モードON：相手ターン中でもカードプレイ・攻撃等の制限を解除しました。');
        } else {
            addLog('sys', '🔒 ターン制限モードON：相手ターン中の誤操作ロックを有効にしました。');
        }
    };

    function canActMain() {
        return TCG.BattleNet.mode === 'solo' || isMyTurn || freeControlMode;
    }

    // 自分のスタートステップ開始（①スタンド＆リフレッシュ → ②開始時効果確認 → ③チャージ＆④ドロー → ⑤メイン）
    function beginMyStartStep() {
        if (matchEnded) return;
        isMyTurn = true;
        myState.turn += 1;
        myState.dyedThisTurn = false;
        currentStep = 'start';
        waitingEndConfirm = false;

        // ① スタンド＆リフレッシュ
        myState.field.forEach(s => {
            s.rested = false;
            s.summonedThisTurn = false;
        });
        myState.en.forEach(e => { e.rested = false; });

        showTurnToast(true, myState.turn);

        // ② 開始時処理の確認判定
        const check = shouldPauseForStep(START_EFFECT_RE);
        if (check.pause) {
            waitingStartConfirm = true;
            const note = check.hits.length > 0 ? `該当候補: ${check.hits.join(' / ')}` : '「ターンの初めに」能力があれば解決してください';
            addLog('sys', `▶ Turn ${myState.turn} スタートステップ①完了：全スタンド・EN全回復（⏸ ②開始時処理の確認待ち：${note}）`);
            TCG.BattleNet.send({
                type: 'STEP_UPDATE',
                step: 'start',
                waiting: true,
                turn: myState.turn,
                note: note
            });
            renderAll();
            syncStateToOpponent();
        } else {
            completeStartStepChargeAndDraw(true);
        }
    }

    // ③ ENチャージ（右端）＆ ④ ドロー（先攻1T目はスキップ）＆ ⑤ メインステップ移行
    function completeStartStepChargeAndDraw(fromAuto = false) {
        if (matchEnded) return;
        waitingStartConfirm = false;
        myState.en.push({ color: '無色', rested: false, sourceCard: '' });

        let drawMsg = '';
        if (myState.turn === 1 && myState.isFirstPlayer) {
            drawMsg = '（先攻1ターン目のためドローなし）';
        } else {
            const res = drawCardInternal();
            drawMsg = res === 'overflow' ? '（手札上限10枚のため墓地送り）' : (res === 'empty' ? '（山札0枚）' : '＋1ドロー');
        }

        currentStep = 'main';
        renderAll();

        const logMsg = fromAuto
            ? `▶ Turn ${myState.turn} スタートステップ自動実行：全スタンド・無色EN+1${drawMsg} → メインステップ`
            : `▶ Turn ${myState.turn} スタートステップ③④完了：無色EN+1${drawMsg} → メインステップ`;
        syncStateToOpponent(logMsg);
        TCG.BattleNet.send({
            type: 'STEP_UPDATE',
            step: 'main',
            waiting: false,
            turn: myState.turn,
            note: ''
        });
        checkLoseConditions();
    }

    // 手動スタートステップ（通常は自動で進むため確認付きフォールバック）
    window.doStartStep = function() {
        if (matchEnded) return;
        if (waitingStartConfirm) {
            completeStartStepChargeAndDraw(false);
            return;
        }
        if (!canActMain()) {
            alert('相手ターン中です。手動で実行する場合は「🔒 ターン制限」を解除してください。');
            return;
        }
        if (!confirm('手動でスタートステップ処理（全スタンド・無色EN+1・1ドロー）を実行しますか？')) return;
        beginMyStartStep();
    };

    // ターン終了（③エンドステップへ移行 → 確認不要ならそのまま相手/次ターンのスタートへ自動送り）
    window.doEndStep = function() {
        if (matchEnded) return;
        if (waitingStartConfirm) {
            alert('スタートステップ②の確認がまだ完了していません。「③ ENチャージ＆④ ドローしてメインへ」を押してください。');
            return;
        }
        if (waitingEndConfirm) {
            finishEndStepAndPassTurn();
            return;
        }
        if (!isMyTurn && !freeControlMode && TCG.BattleNet.mode !== 'solo') {
            alert('現在は相手のターンです。');
            return;
        }

        currentStep = 'end';
        const check = shouldPauseForStep(END_EFFECT_RE);
        if (check.pause) {
            waitingEndConfirm = true;
            const note = check.hits.length > 0 ? `該当候補: ${check.hits.join(' / ')}` : '「ターンの終わりに」能力があれば解決してください';
            addLog('sys', `⏸ 【エンドステップ】${note}（完了したら「ターンを渡す」を押してください）`);
            TCG.BattleNet.send({
                type: 'STEP_UPDATE',
                step: 'end',
                waiting: true,
                turn: myState.turn,
                note: note
            });
            renderAll();
            syncStateToOpponent();
        } else {
            finishEndStepAndPassTurn();
        }
    };

    function finishEndStepAndPassTurn() {
        if (matchEnded) return;
        waitingEndConfirm = false;

        if (TCG.BattleNet.mode === 'solo') {
            addLog('me', `⏭ Turn ${myState.turn} エンドステップ終了 → 次のターンへ自動進行`);
            beginMyStartStep();
            return;
        }

        isMyTurn = false;
        currentStep = 'start';
        oppStepInfo = { step: 'start', waiting: false, turn: (oppState ? oppState.turn : 0) + 1, note: '' };

        const logMsg = `⏭ Turn ${myState.turn} エンドステップ終了 → 相手のスタートステップへ自動移行！`;
        addLog('me', logMsg);
        TCG.BattleNet.send({
            type: 'PASS_TURN',
            fromName: myState.name,
            fromTurn: myState.turn,
            state: getPublicState(),
            logText: `${myState.name}: ${logMsg}`
        });
        showTurnToast(false, oppStepInfo.turn);
        renderAll();
    }

    // ===== ステップ確認バー・操作ロックの描画 =====
    function renderStepUI() {
        const isSolo = (TCG.BattleNet.mode === 'solo');
        const ownerPill = document.getElementById('turn-owner-pill');
        const myBar = document.getElementById('my-status-bar');
        const oppBar = document.getElementById('opp-status-bar');
        const stepStart = document.getElementById('step-pill-start');
        const stepMain = document.getElementById('step-pill-main');
        const stepEnd = document.getElementById('step-pill-end');
        const btnEndStep = document.getElementById('btnEndStep');
        const btnTurnLock = document.getElementById('btnTurnLock');
        const modeSel = document.getElementById('battleStepMode');
        const confirmBanner = document.getElementById('step-confirm-banner');
        const confirmText = document.getElementById('step-confirm-text');
        const confirmBtn = document.getElementById('btnStepConfirmProceed');

        if (modeSel && modeSel.value !== stepPauseMode) {
            modeSel.value = stepPauseMode;
        }

        if (btnTurnLock) {
            btnTurnLock.style.display = isSolo ? 'none' : 'inline-block';
            btnTurnLock.textContent = freeControlMode ? '🔓 自由操作ON' : '🔒 ターン制限';
            btnTurnLock.classList.toggle('free-on', freeControlMode);
        }

        const activeStep = (isSolo || isMyTurn) ? currentStep : oppStepInfo.step;
        const isPausedHere = waitingStartConfirm || waitingEndConfirm;

        if (ownerPill) {
            if (isSolo) {
                ownerPill.textContent = `SOLO T${myState.turn}`;
                ownerPill.className = 'turn-owner-pill is-me';
            } else if (isMyTurn) {
                ownerPill.textContent = `🟢 自分のターン T${myState.turn}`;
                ownerPill.className = 'turn-owner-pill is-me';
            } else {
                const ot = oppState ? oppState.turn : oppStepInfo.turn;
                ownerPill.textContent = `🔴 相手のターン T${ot || 1}`;
                ownerPill.className = 'turn-owner-pill is-opp';
            }
        }

        if (myBar) myBar.classList.toggle('active-turn', isSolo || isMyTurn);
        if (oppBar) oppBar.classList.toggle('active-turn', !isSolo && !isMyTurn);

        [
            [stepStart, 'start'],
            [stepMain, 'main'],
            [stepEnd, 'end']
        ].forEach(([el, stepKey]) => {
            if (!el) return;
            el.className = 'step-pill';
            if (activeStep === stepKey) {
                if (isSolo || isMyTurn) {
                    el.classList.add('active');
                    if (isPausedHere) el.classList.add('paused');
                } else {
                    el.classList.add('active-opp');
                }
            }
        });

        if (btnEndStep) {
            if (waitingStartConfirm) {
                btnEndStep.disabled = true;
                btnEndStep.textContent = '⏸ 開始時処理中';
                btnEndStep.className = 'btn-gray btn-sm';
            } else if (waitingEndConfirm) {
                btnEndStep.disabled = false;
                btnEndStep.textContent = isSolo ? '▶ 次のターンへ' : '▶ 相手へ渡す';
                btnEndStep.className = 'btn-warn btn-sm';
            } else if (isSolo || isMyTurn || freeControlMode) {
                btnEndStep.disabled = false;
                btnEndStep.textContent = '⏭ ターン終了';
                btnEndStep.className = 'btn-green btn-sm';
            } else {
                btnEndStep.disabled = true;
                btnEndStep.textContent = '⏳ 相手ターン中';
                btnEndStep.className = 'btn-gray btn-sm';
            }
        }

        if (confirmBanner && confirmText && confirmBtn) {
            if (waitingStartConfirm) {
                const hits = findTimingCardsOnFields(START_EFFECT_RE);
                confirmText.textContent = hits.length > 0
                    ? `⏸ スタートステップ②（開始時処理）：${hits.join(' / ')} の効果を解決後に進んでください`
                    : '⏸ スタートステップ②（開始時処理）：①全スタンド完了。効果解決後に進んでください';
                confirmBtn.textContent = '③ ENチャージ＆④ ドローしてメインへ ▶';
                confirmBtn.onclick = () => completeStartStepChargeAndDraw(false);
                confirmBtn.style.display = 'inline-block';
                confirmBanner.style.display = 'flex';
            } else if (waitingEndConfirm) {
                const hits = findTimingCardsOnFields(END_EFFECT_RE);
                confirmText.textContent = hits.length > 0
                    ? `⏸ エンドステップ（終了時処理）：${hits.join(' / ')} の効果を解決後にターンを渡してください`
                    : '⏸ エンドステップ（終了時処理）：「ターンの終わりに」能力を解決後に進んでください';
                confirmBtn.textContent = isSolo ? '次のターンへ進む ▶' : '相手へターンを渡す ▶';
                confirmBtn.onclick = () => finishEndStepAndPassTurn();
                confirmBtn.style.display = 'inline-block';
                confirmBanner.style.display = 'flex';
            } else if (!matchEnded && !isSolo && !isMyTurn && oppStepInfo.waiting) {
                const stepName = oppStepInfo.step === 'start' ? 'スタートステップ②' : 'エンドステップ';
                confirmText.textContent = `⏳ 相手が${stepName}の効果処理を確認中です...${oppStepInfo.note ? '（' + oppStepInfo.note + '）' : ''}`;
                confirmBtn.style.display = 'none';
                confirmBanner.style.display = 'flex';
            } else {
                confirmBanner.style.display = 'none';
            }
        }
    }

    // ===== 右サイドバー：カード拡大プレビュー =====
    function showCardPreview(card, isBoardUnit = false) {
        const body = document.getElementById('card-preview-body');
        const badge = document.getElementById('preview-badge');
        if (!body || !card) return;

        badge.textContent = card.type || (card.isSpell ? 'スペル' : 'サモン');

        const powText = isBoardUnit
            ? `Pow: ${card.currentPower}${card.currentPower !== card.power ? ` (元${card.power})` : ''}`
            : `Pow: ${card.power}`;
        const stateBadge = isBoardUnit
            ? `<span class="preview-chip">${card.rested ? 'レスト' : 'スタンド'}${card.summonedThisTurn ? ' / 酔い' : ''}</span>`
            : '';

        const effectHtml = card.effect
            ? TCG.CardDB.parseColorTags(card.effect)
            : '<span style="color:#64748b;">（効果テキストなし）</span>';

        body.innerHTML = `
            <div class="preview-ruby">${TCG.escapeHtml(card.ruby || '')}</div>
            <div class="preview-name">${TCG.escapeHtml(card.name)}</div>
            <div class="preview-meta-row">
                <span class="preview-chip">コスト: ${card.cost} (${TCG.escapeHtml(card.colorRaw || '無色')})</span>
                ${!card.isSpell ? `<span class="preview-chip pow">${powText}</span>` : ''}
                ${!card.isSpell ? `<span class="preview-chip dmg">打点: ${card.damage}</span>` : ''}
                ${stateBadge}
            </div>
            <div class="preview-effect-box">${effectHtml}</div>
        `;
    }

    function resetCardPreview() {
        const body = document.getElementById('card-preview-body');
        const badge = document.getElementById('preview-badge');
        if (badge) badge.textContent = '';
        if (body) {
            body.innerHTML = '<div class="preview-placeholder">盤面や手札のカードにカーソルを合わせると、効果テキストとステータスがここに拡大表示されます。</div>';
        }
    }

    // ===== 試合終了・投了・準備部屋への帰還 =====
    window.surrenderMatch = function() {
        if (matchEnded) {
            window.returnToPrepRoom(false);
            return;
        }
        if (!confirm('投了して試合を終了しますか？')) return;
        triggerMatchEnd(false, `${myState.name}が投了しました。`, true);
    };

    function triggerMatchEnd(iWon, reasonText, notifyOpponent) {
        if (matchEnded) return;
        matchEnded = true;
        waitingStartConfirm = false;
        waitingEndConfirm = false;
        oppStepInfo.waiting = false;
        renderStepUI();

        addLog('sys', iWon ? `🏆 勝利！ ${reasonText}` : `💀 敗北... ${reasonText}`);
        if (notifyOpponent && TCG.BattleNet.isConnected()) {
            TCG.BattleNet.send({
                type: 'MATCH_END',
                senderWon: iWon,
                reason: reasonText
            });
        }

        openResultModal(iWon, reasonText);
    }

    function openResultModal(iWon, reasonText) {
        document.getElementById('result-icon').textContent = iWon ? '🏆' : '💀';
        document.getElementById('result-title').textContent = iWon ? 'VICTORY!' : 'DEFEAT...';
        document.getElementById('result-title').style.color = iWon ? '#34d399' : '#f87171';
        document.getElementById('result-reason').textContent = reasonText;

        const returnBtn = document.getElementById('btnResultReturnRoom');
        returnBtn.textContent = (TCG.BattleNet.mode === 'solo')
            ? '🏠 ロビーへ戻る'
            : '🏠 準備部屋へ戻る（そのまま再戦）';

        document.getElementById('result-modal').classList.add('open');
    }

    window.closeResultModal = function() {
        document.getElementById('result-modal').classList.remove('open');
    };

    window.returnToPrepRoom = function(askConfirm) {
        if (TCG.BattleNet.mode === 'solo') {
            if (askConfirm && !confirm('1人回しを終了してロビーへ戻りますか？')) return;
            closeResultModal();
            setConnBadge('待機中', '');
            switchScreen('lobby');
            return;
        }

        if (askConfirm && !matchEnded) {
            if (!confirm('対戦を中断して準備部屋へ戻りますか？（通信は維持されます）')) return;
        }

        closeResultModal();
        waitingStartConfirm = false;
        waitingEndConfirm = false;
        roomState.myReady = false;
        roomState.matchLaunching = false;

        TCG.BattleNet.send({
            type: 'RETURN_TO_ROOM',
            name: myState.name
        });

        switchScreen('room');
        sendRoomUpdate();
        renderRoomView();
        addRoomChat('sys', '準備部屋へ戻りました。デッキやルールを変更して再戦できます。');
    };

    function ensureDeckReady() {
        if (activeDeckNames.length === 0) {
            if (confirm('選択中のデッキが空です。スプレッドシートのカードからテスト用仮デッキを自動生成してセットしますか？')) {
                window.generateSampleDeck();
                return activeDeckNames.length > 0;
            }
            return false;
        }
        return true;
    }

    // ===== ゲーム盤面リセット =====
    window.resetGame = function(ask = true) {
        if (ask && !confirm('自分の盤面を初期状態にリセットしますか？')) return;

        const mode = (TCG.BattleNet.mode === 'solo')
            ? document.getElementById('ruleMode').value
            : roomState.ruleMode;
        const cfg = (mode === 'simple') ? TCG.CONFIG.RULES.SIMPLE : TCG.CONFIG.RULES.NORMAL;
        const prevIsFirst = myState.isFirstPlayer;

        matchEnded = false;
        waitingStartConfirm = false;
        waitingEndConfirm = false;
        currentStep = 'main';
        lastDyedEnIndex = -1;

        myState = createInitialState();
        myState.name = document.getElementById('playerName').value.trim() || 'プレイヤー';
        myState.life = cfg.life;
        myState.isFirstPlayer = prevIsFirst;
        myState.deck = shuffleArray(activeDeckNames.map(n => ({ ...TCG.CardDB.map[n] })));

        for (let i = 0; i < cfg.hand && myState.deck.length > 0; i++) {
            myState.hand.push(myState.deck.pop());
        }

        if (TCG.BattleNet.mode === 'solo') {
            isMyTurn = true;
            myState.turn = 1;
            myState.en.push({ color: '無色', rested: false, sourceCard: '' });
            if (!prevIsFirst) drawCardInternal();
        } else if (prevIsFirst) {
            isMyTurn = true;
            myState.turn = 1;
            myState.en.push({ color: '無色', rested: false, sourceCard: '' });
        } else {
            isMyTurn = false;
            myState.turn = 0;
        }

        resetCardPreview();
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

    // ===== ドロー・シャッフル =====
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
        if (matchEnded) return;
        if (myState.life <= 0) {
            triggerMatchEnd(false, `${myState.name}のライフが0になりました。`, true);
        } else if (myState.deck.length === 0) {
            triggerMatchEnd(false, `${myState.name}のデッキが0枚になりました（デッキアウト）。`, true);
        }
    }

    // ===== EN操作 ＆ 左から自動EN染め =====
    function toggleEN(index) {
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

    function findLeftmostColorlessEnIndex() {
        return myState.en.findIndex(e => e.color === '無色');
    }

    function autoDyeLeftmostEN(handIdx) {
        if (!canActMain()) {
            alert('相手ターン中はENを染められません。（カード効果の場合は「🔒 ターン制限」を解除してください）');
            return;
        }
        if (myState.dyedThisTurn) {
            alert('ENを染めるのは1ターンに1回までです！');
            return;
        }
        const targetIdx = findLeftmostColorlessEnIndex();
        if (targetIdx === -1) {
            alert('染められる「無色ENスロット」がありません！');
            return;
        }
        const card = myState.hand[handIdx];
        if (!card || card.mainColor === '無色') {
            alert('このカードには色コストがないため、ENを染められません。');
            return;
        }

        myState.hand.splice(handIdx, 1);
        const slot = myState.en[targetIdx];
        slot.color = card.mainColor;
        slot.sourceCard = card.name;
        myState.dyedThisTurn = true;

        // 染まったスロットを視覚的に強調フラッシュ
        lastDyedEnIndex = targetIdx;
        if (dyeAnimTimer) clearTimeout(dyeAnimTimer);
        dyeAnimTimer = setTimeout(() => {
            lastDyedEnIndex = -1;
            const enContainer = document.getElementById('my-en-slots');
            if (enContainer && enContainer.children[targetIdx]) {
                enContainer.children[targetIdx].classList.remove('just-dyed');
            }
        }, 1250);

        window.closeModal();
        renderAll();
        const restNote = slot.rested ? '（※レスト状態のまま維持）' : '';
        syncStateToOpponent(`🎨 「${card.name}」で左から${targetIdx + 1}番目の無色ENを【${slot.color}】に染めました！${restNote}`);
    }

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
        showCardPreview(card, false);
        const payableIndices = tryAutoPayCost(card);
        const maxField = TCG.CONFIG.RULES.MAX_FIELD_SUMMONS;
        const turnAllowed = canActMain();
        const leftColorlessIdx = findLeftmostColorlessEnIndex();

        document.getElementById('modal-title').textContent = card.name;
        document.getElementById('modal-sub').textContent =
            `${card.type} ｜ コスト: ${card.cost} (${card.colorRaw || '無色'})` +
            (!card.isSpell ? ` ｜ Pow: ${card.power} / 打点: ${card.damage}` : '');
        document.getElementById('modal-effect').innerHTML = card.effect
            ? TCG.CardDB.parseColorTags(card.effect)
            : '（効果テキストなし）';

        const actions = document.getElementById('modal-actions');
        actions.innerHTML = '';

        if (!card.isSpell) {
            const fieldFull = myState.field.length >= maxField;
            let summonLabel;
            if (!turnAllowed) summonLabel = '🔒 相手ターン中（自由操作ONで可）';
            else if (fieldFull) summonLabel = `🚫 場が上限(${maxField}体)のため出せません`;
            else if (payableIndices) summonLabel = `✨ コスト自動支払いで召喚（EN ${card.cost} 消費）`;
            else summonLabel = `⚠️ EN不足（コスト ${card.cost} / ${card.colorRaw}）`;

            addModalBtn(
                actions,
                summonLabel,
                'btn-green',
                () => playCardFromHand(handIdx, true),
                !turnAllowed || fieldFull || !payableIndices
            );
            addModalBtn(
                actions,
                !turnAllowed ? '🔒 効果召喚（自由操作ONで可）' : '🃏 コスト軽減・効果で召喚（EN消費なし）',
                '',
                () => playCardFromHand(handIdx, false),
                !turnAllowed || fieldFull
            );
        } else {
            let spellLabel;
            if (!turnAllowed) spellLabel = '🔒 相手ターン中（自由操作ONで可）';
            else if (payableIndices) spellLabel = `⚡ コスト自動支払いでスペル使用（EN ${card.cost} 消費）`;
            else spellLabel = `⚠️ EN不足（コスト ${card.cost} / ${card.colorRaw}）`;

            addModalBtn(
                actions,
                spellLabel,
                'btn-green',
                () => playCardFromHand(handIdx, true),
                !turnAllowed || !payableIndices
            );
            addModalBtn(
                actions,
                !turnAllowed ? '🔒 効果スペル使用（自由操作ONで可）' : '⚡ コスト軽減・効果でスペル使用（EN消費なし）',
                '',
                () => playCardFromHand(handIdx, false),
                !turnAllowed
            );
        }

        // 左から自動EN染めボタン
        let dyeLabel = '';
        let dyeDisabled = false;
        if (!turnAllowed) {
            dyeLabel = '🔒 相手ターン中はEN染め不可';
            dyeDisabled = true;
        } else if (myState.dyedThisTurn) {
            dyeLabel = '🎨 ENを染める（今ターン使用済）';
            dyeDisabled = true;
        } else if (card.mainColor === '無色') {
            dyeLabel = '🎨 無色カードのためEN染め不可';
            dyeDisabled = true;
        } else if (leftColorlessIdx === -1) {
            dyeLabel = '🎨 無色ENスロットがありません';
            dyeDisabled = true;
        } else {
            dyeLabel = `🎨 ENを染める（左から${leftColorlessIdx + 1}番目 → ${card.mainColor}）`;
        }
        addModalBtn(actions, dyeLabel, 'btn-warn', () => autoDyeLeftmostEN(handIdx), dyeDisabled);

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
        if (!canActMain()) {
            alert('相手ターン中です。効果でプレイする場合は「🔒 ターン制限」を解除してください。');
            return;
        }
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
        showCardPreview(unit, true);

        const turnAllowed = canActMain();

        document.getElementById('modal-title').textContent = unit.name;
        document.getElementById('modal-sub').textContent =
            `${unit.type} ｜ 現在Pow: ${unit.currentPower} (元${unit.power}) ｜ 打点: ${unit.damage} ｜ ${unit.rested ? 'レスト' : 'スタンド'}`;
        document.getElementById('modal-effect').innerHTML = unit.effect
            ? TCG.CardDB.parseColorTags(unit.effect)
            : '（効果テキストなし）';

        const actions = document.getElementById('modal-actions');
        actions.innerHTML = '';

        if (side === 'me') {
            if (!unit.rested) {
                addModalBtn(
                    actions,
                    turnAllowed ? `⚔️ 相手プレイヤーへ攻撃宣言（打点: ${unit.damage}）` : '🔒 相手ターン中は攻撃不可',
                    'btn-red',
                    () => {
                        unit.rested = true;
                        window.closeModal();
                        renderAll();
                        syncStateToOpponent(`⚔️ 「${unit.name}」で相手プレイヤーへ攻撃宣言！（打点: ${unit.damage}）`);
                        TCG.BattleNet.send({ type: 'DIRECT_ATTACK', attacker: unit.name, damage: unit.damage });
                    },
                    !turnAllowed
                );
                addModalBtn(
                    actions,
                    turnAllowed ? '⚔️ 相手サモンへ攻撃（レストにしてログ宣言）' : '🔒 相手ターン中は攻撃不可',
                    'btn-warn',
                    () => {
                        unit.rested = true;
                        window.closeModal();
                        renderAll();
                        syncStateToOpponent(`⚔️ 「${unit.name}」（Pow:${unit.currentPower}）が相手サモンへ攻撃宣言！`);
                    },
                    !turnAllowed
                );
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
            showCardPreview(unit, true);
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
                const btn = addModalBtn(actions, label, 'btn-gray', () => {
                    if (side !== 'me') {
                        showCardPreview(c, false);
                        return;
                    }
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
                btn.onmouseenter = () => showCardPreview(c, false);
            });
        }
        addModalBtn(actions, '閉じる', '', window.closeModal);
        document.getElementById('modal-backdrop').classList.add('open');
    };

    // ===== バースト宣言・チャット =====
    window.declareBurst = function() {
        const type = prompt('発動するバースト種類を入力してください（AB / LB / CB など）', 'AB');
        if (!type) return;
        const msg = `💥 【バースト：${type}】発動を宣言しました！`;
        addLog('me', msg);
        TCG.BattleNet.send({ type: 'LOG', text: `${myState.name}: ${msg}` });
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
        if (!msg || !msg.type) return;

        switch (msg.type) {
            case 'ROOM_FULL':
                alert('その準備部屋はすでに満員（2人接続済み）です。別の合言葉をお使いください。');
                TCG.BattleNet.disconnect();
                setConnBadge('待機中', '');
                switchScreen('lobby');
                break;

            case 'ROOM_HELLO':
                roomState.oppConnected = true;
                roomState.oppName = msg.name || '対戦相手';
                roomState.oppDeckName = msg.deckName || '未選択';
                roomState.oppDeckCount = msg.deckCount || 0;
                roomState.oppReady = !!msg.ready;
                if (TCG.BattleNet.role === 'guest' && msg.ruleMode) {
                    roomState.ruleMode = msg.ruleMode;
                    roomState.firstOrderMode = msg.firstOrderMode || 'random';
                    roomState.stepPauseMode = msg.stepPauseMode || 'effects';
                }
                addRoomChat('sys', `${roomState.oppName} が準備部屋に合流しました！`);
                renderRoomView();
                checkAutoStartMatch();
                break;

            case 'ROOM_UPDATE':
                roomState.oppName = msg.name || roomState.oppName;
                roomState.oppDeckName = msg.deckName || '未選択';
                roomState.oppDeckCount = msg.deckCount || 0;
                roomState.oppReady = !!msg.ready;
                renderRoomView();
                checkAutoStartMatch();
                break;

            case 'ROOM_SETTINGS':
                if (TCG.BattleNet.role === 'guest') {
                    roomState.ruleMode = msg.ruleMode || 'normal';
                    roomState.firstOrderMode = msg.firstOrderMode || 'random';
                    roomState.stepPauseMode = msg.stepPauseMode || 'effects';
                    roomState.myReady = false;
                    roomState.oppReady = false;
                    const ruleLabel = roomState.ruleMode === 'simple' ? '簡易テスト(20枚/ライフ10)' : '通常(40枚/ライフ20)';
                    const orderLabel = roomState.firstOrderMode === 'random' ? '自動ランダム' : (roomState.firstOrderMode === 'host' ? 'ホスト先攻' : 'ゲスト先攻');
                    addRoomChat('sys', `ホストが設定変更：${ruleLabel} ／ 先攻: ${orderLabel} ／ ステップ: ${stepModeLabel(roomState.stepPauseMode)}（準備完了をリセット）`);
                    renderRoomView();
                }
                break;

            case 'ROOM_CHAT':
                addRoomChat('opp', msg.text);
                break;

            case 'START_MATCH': {
                const myIsFirst = (TCG.BattleNet.role === 'host') ? !!msg.hostIsFirst : !msg.hostIsFirst;
                roomState.ruleMode = msg.ruleMode || roomState.ruleMode;
                roomState.stepPauseMode = msg.stepPauseMode || 'effects';
                launchMatch({
                    ruleMode: roomState.ruleMode,
                    myIsFirst: myIsFirst,
                    stepMode: roomState.stepPauseMode,
                    isSolo: false
                });
                break;
            }

            case 'STEP_MODE_CHANGE':
                stepPauseMode = msg.stepPauseMode || 'effects';
                roomState.stepPauseMode = stepPauseMode;
                addLog('sys', `${msg.by || '対戦相手'} がステップ確認モードを「${stepModeLabel(stepPauseMode)}」に変更しました。`);
                renderStepUI();
                break;

            case 'STEP_UPDATE':
                oppStepInfo = {
                    step: msg.step || 'main',
                    waiting: !!msg.waiting,
                    turn: msg.turn || oppStepInfo.turn,
                    note: msg.note || ''
                };
                renderStepUI();
                break;

            case 'PASS_TURN':
                if (msg.state) {
                    oppState = msg.state;
                }
                if (msg.logText) addLog('opp', msg.logText);
                renderOpponent();
                beginMyStartStep();
                break;

            case 'MATCH_END':
                triggerMatchEnd(!msg.senderWon, msg.reason || '試合が終了しました。', false);
                break;

            case 'RETURN_TO_ROOM':
                roomState.oppReady = false;
                if (currentView === 'battle') {
                    addLog('sys', `🏠 ${msg.name || '対戦相手'} が準備部屋へ戻りました。`);
                } else {
                    addRoomChat('sys', `🏠 ${msg.name || '対戦相手'} が準備部屋へ戻ってきました。`);
                    sendRoomUpdate();
                    renderRoomView();
                }
                break;

            case 'SYNC_STATE':
                oppState = msg.state;
                if (msg.logText) addLog('opp', msg.logText);
                renderOpponent();
                break;

            case 'LOG':
                addLog('opp', msg.text);
                break;

            case 'DIRECT_ATTACK':
                pendingDamageAmount = msg.damage;
                document.getElementById('damage-alert-text').textContent =
                    `⚔️ 相手の「${msg.attacker}」から直接攻撃！（打点: ${msg.damage}）バースト処理後に適用してください`;
                document.getElementById('btnApplyDamage').onclick = () => {
                    window.changeLife(-pendingDamageAmount);
                    window.dismissDamageAlert();
                };
                document.getElementById('damage-alert').style.display = 'flex';
                break;
        }
    }

    window.dismissDamageAlert = function() {
        document.getElementById('damage-alert').style.display = 'none';
    };

    // ===== 描画処理 =====
    function renderAll() {
        document.getElementById('my-name-label').textContent = myState.name + (myState.isFirstPlayer ? '（先攻）' : '（後攻）');
        document.getElementById('my-turn-info').textContent = `T${myState.turn}`;
        document.getElementById('my-life').textContent = myState.life;
        document.getElementById('my-deck-count').textContent = myState.deck.length;
        document.getElementById('my-hand-count').textContent = myState.hand.length;
        document.getElementById('my-grave-count').textContent = myState.graveyard.length;
        document.getElementById('my-field-count').textContent = `${myState.field.length} / 7`;
        document.getElementById('dye-status-text').textContent = myState.dyedThisTurn ? 'EN染め：使用済' : 'EN染め：未使用（左から自動）';

        const fieldGrid = document.getElementById('my-field-grid');
        fieldGrid.innerHTML = '';
        myState.field.forEach((u, idx) => {
            fieldGrid.appendChild(createBoardCardEl(u, () => openFieldModal('me', idx)));
        });

        const enContainer = document.getElementById('my-en-slots');
        enContainer.innerHTML = '';
        const standEnCount = myState.en.filter(e => !e.rested).length;
        document.getElementById('my-en-summary').textContent = `${standEnCount}/${myState.en.length}`;
        myState.en.forEach((slot, idx) => {
            const el = document.createElement('div');
            el.className = `en-slot en-${slot.color} ${slot.rested ? 'rested' : ''} ${idx === lastDyedEnIndex ? 'just-dyed' : ''}`;
            el.textContent = slot.color === '無色' ? '無' : slot.color;
            const stateStr = slot.rested ? 'レスト' : 'スタンド';
            el.title = slot.sourceCard
                ? `スロット${idx + 1}: ${slot.color}EN（元: ${slot.sourceCard}）[${stateStr}]`
                : `スロット${idx + 1}: ${slot.color}EN [${stateStr}]`;
            el.onclick = () => toggleEN(idx);
            enContainer.appendChild(el);
        });

        const handList = document.getElementById('my-hand-list');
        handList.innerHTML = '';
        myState.hand.forEach((c, idx) => {
            const div = document.createElement('div');
            div.className = `hand-card c-${c.mainColor}`;
            div.onclick = () => openHandModal(idx);
            div.onmouseenter = () => showCardPreview(c, false);
            div.innerHTML = `
                <div class="hand-cost-row">
                    <span class="cost-badge">${c.cost} ${TCG.escapeHtml(c.colorRaw)}</span>
                    <span style="color:#94a3b8;">${c.isSpell ? 'スペル' : 'サモン'}</span>
                </div>
                <div class="card-title">${TCG.escapeHtml(c.name)}</div>
                ${!c.isSpell ? `<div class="card-stats-mini"><span class="pow-val">P:${c.power}</span><span class="dmg-val">打:${c.damage}</span></div>` : '<div class="card-meta">魔法・効果</div>'}
            `;
            handList.appendChild(div);
        });

        renderOpponent();
        renderStepUI();
    }

    function renderOpponent() {
        if (!oppState) return;
        document.getElementById('opp-name').textContent = oppState.name + (oppState.isFirstPlayer ? '（先攻）' : '（後攻）');
        document.getElementById('opp-turn-badge').textContent = `T${oppState.turn}`;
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
        document.getElementById('opp-en-summary').textContent = `${standCount}/${oppState.en.length}`;
        oppState.en.forEach((slot, idx) => {
            const el = document.createElement('div');
            el.className = `en-slot en-${slot.color} ${slot.rested ? 'rested' : ''}`;
            el.textContent = slot.color === '無色' ? '無' : slot.color;
            el.title = `相手スロット${idx + 1}: ${slot.color}EN`;
            oppEn.appendChild(el);
        });
    }

    function createBoardCardEl(u, onClick) {
        const div = document.createElement('div');
        div.className = `board-card c-${u.mainColor} ${u.rested ? 'rested' : ''} ${u.summonedThisTurn ? 'sick' : ''}`;
        div.onclick = onClick;
        div.onmouseenter = () => showCardPreview(u, true);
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
        return b;
    }

    window.closeModal = function() {
        document.getElementById('modal-backdrop').classList.remove('open');
        document.getElementById('modal-effect').style.display = 'block';
    };

    function addLog(kind, text) {
        const list = document.getElementById('log-list');
        if (!list) return;
        const div = document.createElement('div');
        div.className = `log-entry ${kind}`;
        const time = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
        div.textContent = `[${time}] ${text}`;
        list.appendChild(div);
        list.scrollTop = list.scrollHeight;

        if (isLogCollapsed || isSidebarCollapsed) {
            unreadLogCount += 1;
            updateUnreadBadges();
        }
    }

    function resetUnreadLogs() {
        unreadLogCount = 0;
        updateUnreadBadges();
    }

    function updateUnreadBadges() {
        const logBadge = document.getElementById('log-unread-badge');
        const sideBadge = document.getElementById('sidebar-unread-badge');
        const show = unreadLogCount > 0;
        const label = unreadLogCount > 99 ? '99+' : String(unreadLogCount);
        if (logBadge) {
            logBadge.textContent = label;
            logBadge.style.display = (show && isLogCollapsed) ? 'inline-block' : 'none';
        }
        if (sideBadge) {
            sideBadge.textContent = label;
            sideBadge.style.display = (show && isSidebarCollapsed) ? 'inline-block' : 'none';
        }
    }

    window.toggleLogPanel = function() {
        isLogCollapsed = !isLogCollapsed;
        const logPanel = document.getElementById('log-panel');
        const sideContent = document.getElementById('sidebar-content');
        const btn = document.getElementById('btnToggleLog');
        if (logPanel) logPanel.classList.toggle('collapsed', isLogCollapsed);
        if (sideContent) sideContent.classList.toggle('log-is-collapsed', isLogCollapsed);
        if (btn) btn.textContent = isLogCollapsed ? '▲ 開く' : '▼ 畳む';

        if (!isLogCollapsed && !isSidebarCollapsed) {
            resetUnreadLogs();
            const list = document.getElementById('log-list');
            if (list) list.scrollTop = list.scrollHeight;
        } else {
            updateUnreadBadges();
        }
    };

    window.toggleSidebar = function() {
        isSidebarCollapsed = !isSidebarCollapsed;
        const sidebar = document.getElementById('battle-sidebar');
        if (sidebar) sidebar.classList.toggle('sidebar-collapsed', isSidebarCollapsed);

        if (!isSidebarCollapsed && !isLogCollapsed) {
            resetUnreadLogs();
            const list = document.getElementById('log-list');
            if (list) list.scrollTop = list.scrollHeight;
        } else {
            updateUnreadBadges();
        }
    };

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
