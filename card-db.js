// ==========================================
// カードDB・FAQ読み込み＆テキスト装飾（共有）
// ==========================================
window.TCG = window.TCG || {};

TCG.CardDB = {
    list: [],
    map: {},
    loaded: false,

    // スプレッドシートからカード一覧を読み込む
    async loadCards(forceReload = false) {
        if (this.loaded && !forceReload) return this.list;

        const url = TCG.CONFIG.CARDS_TSV_URL + '&t=' + Date.now();
        const response = await fetch(url);
        if (!response.ok) throw new Error('HTTP ' + response.status);

        const tsv = await response.text();
        const rows = tsv.split(/\r?\n/);

        this.list = [];
        this.map = {};

        for (let i = 1; i < rows.length; i++) {
            const cols = rows[i].split('\t');
            if (cols.length >= 6 && cols[1].trim() !== '') {
                const name = cols[1].trim();
                const type = cols[2]?.trim() || 'サモン';
                const costRaw = cols[3]?.trim() || '';
                const colorRaw = cols[4]?.trim() || '';
                const effect = cols[5]?.trim() || '';
                const powerRaw = cols[6]?.trim() || '';
                const damageRaw = cols[7]?.trim() || '';

                const colorCosts = [];
                for (const ch of colorRaw) {
                    if (TCG.CONFIG.COLOR_CHARS.includes(ch)) {
                        colorCosts.push(ch);
                    }
                }

                const card = {
                    ruby: cols[0]?.trim() || '',
                    name: name,
                    type: type,
                    costRaw: costRaw,
                    cost: parseInt(costRaw, 10) || 0,
                    color: colorRaw,
                    colorRaw: colorRaw,
                    mainColor: colorCosts[0] || '無色',
                    colorCosts: colorCosts,
                    effect: effect,
                    powerRaw: powerRaw,
                    power: parseInt(powerRaw, 10) || 0,
                    damageRaw: damageRaw,
                    damage: parseInt(damageRaw, 10) || 0,
                    isSpell: type.includes('スペル') || type.includes('魔法')
                };

                this.list.push(card);
                this.map[name] = card;
            }
        }

        this.loaded = true;
        return this.list;
    },

    // スプレッドシートからFAQ一覧を読み込む
    async loadFAQ() {
        const url = TCG.CONFIG.FAQ_TSV_URL + '&t=' + Date.now();
        const response = await fetch(url);
        if (!response.ok) throw new Error('HTTP ' + response.status);

        const tsv = await response.text();
        const rows = tsv.split(/\r?\n/);
        const faqList = [];

        for (let i = 1; i < rows.length; i++) {
            const cols = rows[i].split('\t');
            if (cols.length >= 2) {
                const question = cols[0].trim();
                const answer = cols[1].trim();
                if (question && answer) {
                    faqList.push({ question, answer });
                }
            }
        }
        return faqList;
    },

    // [赤]文字[/赤] のような色タグをHTMLへ変換
    parseColorTags(text) {
        if (!text) return '';
        let htmlText = TCG.escapeHtml(text);
        const colorMap = {
            '赤': 'text-red', 'red': 'text-red',
            '青': 'text-blue', 'blue': 'text-blue',
            '緑': 'text-green', 'green': 'text-green',
            '紫': 'text-purple', 'purple': 'text-purple',
            '橙': 'text-orange', 'orange': 'text-orange',
            '黄': 'text-yellow', 'yellow': 'text-yellow'
        };
        htmlText = htmlText.replace(/\[(.*?)\](.*?)\[\/.*?\]/g, (match, colorName, content) => {
            const cssClass = colorMap[colorName];
            return cssClass ? `<span class="${cssClass}">${content}</span>` : match;
        });
        return htmlText;
    }
};
