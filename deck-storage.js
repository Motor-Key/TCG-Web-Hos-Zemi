// ==========================================
// 複数デッキ保存・デッキコード入出力（共有）
// ==========================================
window.TCG = window.TCG || {};

TCG.DeckStorage = {
    KEY_DECKS: 'myTcgDecks_v1',
    KEY_ACTIVE: 'myTcgActiveDeckId_v1',
    LEGACY_KEY: 'myTcgDeck',
    CODE_PREFIX: 'TCGDECK1:',

    decks: [],
    activeId: null,

    // 初期化＆旧バージョン(単一デッキ)からの自動移行
    init() {
        let savedDecks = null;
        try {
            const raw = localStorage.getItem(this.KEY_DECKS);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    savedDecks = parsed;
                }
            }
        } catch (e) {
            console.warn('デッキデータの読み込みに失敗したため初期化します:', e);
        }

        if (savedDecks) {
            this.decks = savedDecks;
        } else {
            // 旧キー(myTcgDeck)があれば自動引き継ぎ
            let legacyCards = [];
            try {
                const legacyRaw = localStorage.getItem(this.LEGACY_KEY);
                if (legacyRaw) {
                    const parsed = JSON.parse(legacyRaw);
                    if (Array.isArray(parsed)) legacyCards = parsed;
                }
            } catch (e) {
                legacyCards = [];
            }

            const firstDeck = {
                id: this._genId(),
                name: 'マイデッキ1',
                cards: legacyCards,
                updatedAt: Date.now()
            };
            this.decks = [firstDeck];
            this.activeId = firstDeck.id;
            this.save();
        }

        const savedActive = localStorage.getItem(this.KEY_ACTIVE);
        if (savedActive && this.decks.some(d => d.id === savedActive)) {
            this.activeId = savedActive;
        } else {
            this.activeId = this.decks[0].id;
            this.save();
        }
    },

    _genId() {
        return 'deck_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
    },

    save() {
        localStorage.setItem(this.KEY_DECKS, JSON.stringify(this.decks));
        if (this.activeId) {
            localStorage.setItem(this.KEY_ACTIVE, this.activeId);
        }
        // 後方互換のためアクティブデッキを旧キーにも同期しておく
        const active = this.getActiveDeck();
        if (active) {
            localStorage.setItem(this.LEGACY_KEY, JSON.stringify(active.cards));
        }
    },

    getAllDecks() {
        if (this.decks.length === 0) this.init();
        return this.decks;
    },

    getDeckById(id) {
        if (this.decks.length === 0) this.init();
        return this.decks.find(d => d.id === id) || null;
    },

    getActiveDeck() {
        if (this.decks.length === 0) this.init();
        return this.decks.find(d => d.id === this.activeId) || this.decks[0];
    },

    setActiveDeck(id) {
        if (this.decks.some(d => d.id === id)) {
            this.activeId = id;
            this.save();
            return true;
        }
        return false;
    },

    createDeck(name, initialCards = []) {
        const deckName = (name || '').trim() || `マイデッキ${this.decks.length + 1}`;
        const newDeck = {
            id: this._genId(),
            name: deckName,
            cards: [...initialCards],
            updatedAt: Date.now()
        };
        this.decks.push(newDeck);
        this.activeId = newDeck.id;
        this.save();
        return newDeck;
    },

    renameDeck(id, newName) {
        const deck = this.getDeckById(id);
        const trimmed = (newName || '').trim();
        if (!deck || !trimmed) return false;
        deck.name = trimmed;
        deck.updatedAt = Date.now();
        this.save();
        return true;
    },

    duplicateDeck(id) {
        const src = this.getDeckById(id);
        if (!src) return null;
        return this.createDeck(`${src.name} のコピー`, src.cards);
    },

    deleteDeck(id) {
        if (this.decks.length <= 1) {
            return { ok: false, message: 'デッキが1つしかないため削除できません。「空にする」をご利用ください。' };
        }
        const idx = this.decks.findIndex(d => d.id === id);
        if (idx === -1) return { ok: false, message: '対象デッキが見つかりません。' };

        this.decks.splice(idx, 1);
        if (this.activeId === id) {
            this.activeId = this.decks[Math.max(0, idx - 1)].id;
        }
        this.save();
        return { ok: true };
    },

    addCardToActive(cardName) {
        const deck = this.getActiveDeck();
        const maxDeck = TCG.CONFIG.RULES.MAX_DECK_CARDS;
        const maxSame = TCG.CONFIG.RULES.MAX_SAME_CARD;

        if (deck.cards.length >= maxDeck) {
            return { ok: false, message: `デッキは最大${maxDeck}枚までです！` };
        }
        const sameCount = deck.cards.filter(n => n === cardName).length;
        if (sameCount >= maxSame) {
            return { ok: false, message: `「${cardName}」はすでに${maxSame}枚入っています！` };
        }
        deck.cards.push(cardName);
        deck.updatedAt = Date.now();
        this.save();
        return { ok: true };
    },

    removeCardFromActive(cardName) {
        const deck = this.getActiveDeck();
        const idx = deck.cards.indexOf(cardName);
        if (idx !== -1) {
            deck.cards.splice(idx, 1);
            deck.updatedAt = Date.now();
            this.save();
            return true;
        }
        return false;
    },

    clearActiveDeck() {
        const deck = this.getActiveDeck();
        deck.cards = [];
        deck.updatedAt = Date.now();
        this.save();
    },

    // UTF-8安全なBase64エンコード／デコード
    _encodeBase64Utf8(str) {
        const bytes = new TextEncoder().encode(str);
        let binary = '';
        bytes.forEach(b => { binary += String.fromCharCode(b); });
        return btoa(binary);
    },

    _decodeBase64Utf8(b64) {
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return new TextDecoder().decode(bytes);
    },

    // デッキコード書き出し（TCGDECK1:...形式）
    exportDeckCode(deckId) {
        const deck = deckId ? this.getDeckById(deckId) : this.getActiveDeck();
        if (!deck) return '';

        const counts = {};
        deck.cards.forEach(name => {
            counts[name] = (counts[name] || 0) + 1;
        });

        const payload = {
            v: 1,
            n: deck.name,
            c: counts
        };
        return this.CODE_PREFIX + this._encodeBase64Utf8(JSON.stringify(payload));
    },

    // デッキコード読み込み → 新規デッキとして追加保存
    importDeckCode(rawCode) {
        const trimmed = (rawCode || '').trim();
        if (!trimmed) {
            return { ok: false, message: 'デッキコードが入力されていません。' };
        }

        let payload = null;
        try {
            if (trimmed.startsWith(this.CODE_PREFIX)) {
                const b64 = trimmed.slice(this.CODE_PREFIX.length).replace(/\s+/g, '');
                payload = JSON.parse(this._decodeBase64Utf8(b64));
            } else if (trimmed.startsWith('{')) {
                payload = JSON.parse(trimmed);
            } else {
                // プレフィックスを貼り忘れたBase64へのフォールバック
                payload = JSON.parse(this._decodeBase64Utf8(trimmed.replace(/\s+/g, '')));
            }
        } catch (e) {
            return { ok: false, message: 'デッキコードの形式が正しくありません。文字列が途中で切れていないか確認してください。' };
        }

        if (!payload || typeof payload !== 'object' || !payload.c) {
            return { ok: false, message: 'デッキデータの中身を読み取れませんでした。' };
        }

        const maxDeck = TCG.CONFIG.RULES.MAX_DECK_CARDS;
        const maxSame = TCG.CONFIG.RULES.MAX_SAME_CARD;
        const importedCards = [];
        const unknownCards = [];

        if (Array.isArray(payload.c)) {
            for (const name of payload.c) {
                if (typeof name !== 'string' || !name.trim()) continue;
                const same = importedCards.filter(n => n === name).length;
                if (same < maxSame && importedCards.length < maxDeck) {
                    importedCards.push(name);
                    if (TCG.CardDB.loaded && !TCG.CardDB.map[name] && !unknownCards.includes(name)) {
                        unknownCards.push(name);
                    }
                }
            }
        } else if (typeof payload.c === 'object') {
            for (const [name, cnt] of Object.entries(payload.c)) {
                const count = Math.min(maxSame, Math.max(0, parseInt(cnt, 10) || 0));
                for (let i = 0; i < count; i++) {
                    if (importedCards.length >= maxDeck) break;
                    importedCards.push(name);
                }
                if (count > 0 && TCG.CardDB.loaded && !TCG.CardDB.map[name] && !unknownCards.includes(name)) {
                    unknownCards.push(name);
                }
            }
        }

        if (importedCards.length === 0) {
            return { ok: false, message: '読み込めるカードが1枚も含まれていませんでした。' };
        }

        const deckName = (typeof payload.n === 'string' && payload.n.trim())
            ? payload.n.trim()
            : `インポートデッキ${this.decks.length + 1}`;
        const created = this.createDeck(deckName, importedCards);

        return {
            ok: true,
            deck: created,
            unknownCards: unknownCards
        };
    }
};
