// ==========================================
// 通信管理アダプター（PeerJS ＋ 将来のFirebase二重化用）
// ==========================================
window.TCG = window.TCG || {};

TCG.BattleNet = {
    mode: 'solo', // 'solo' | 'peerjs' | 'firebase'
    peer: null,
    conn: null,
    role: null,   // 'host' | 'guest'
    roomName: '',

    onStatusChange: null,
    onLog: null,
    onConnected: null,
    onDisconnected: null,
    onMessage: null,

    // 日本語の合言葉でもPeerJSでエラーにならない安全な英数字IDへ変換
    makePeerId(passphrase) {
        const bytes = new TextEncoder().encode(passphrase.trim());
        const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
        return 'tcg-zemi-v1-' + hex;
    },

    isConnected() {
        return this.mode === 'peerjs' && !!(this.conn && this.conn.open);
    },

    connectPeerJS(role, passphrase, onReady, onError) {
        if (typeof Peer === 'undefined') {
            onError('通信ライブラリ(PeerJS)の読み込みが完了していません。数秒待つか再読み込みしてお試しください。');
            return;
        }

        this.disconnect();
        this.mode = 'peerjs';
        this.role = role;
        this.roomName = passphrase;
        const hostId = this.makePeerId(passphrase);

        if (role === 'host') {
            this.peer = new Peer(hostId);
            this.peer.on('open', () => {
                if (this.onStatusChange) this.onStatusChange('準備部屋（待機中）', '');
                onReady(true);
            });
            this.peer.on('connection', (conn) => {
                // 既に別の相手と接続中なら弾く
                if (this.conn && this.conn.open) {
                    conn.on('open', () => {
                        conn.send({ type: 'ROOM_FULL' });
                        setTimeout(() => conn.close(), 200);
                    });
                    return;
                }
                this._setupConn(conn);
            });
            this.peer.on('error', (err) => {
                if (err.type === 'unavailable-id') {
                    onError('その合言葉の部屋はすでに使われています。別の合言葉にするか「参加」を選んでください。');
                } else {
                    onError('接続エラー: ' + err.type);
                }
            });
        } else {
            this.peer = new Peer();
            let opened = false;
            this.peer.on('open', () => {
                const conn = this.peer.connect(hostId, { reliable: true });
                this._setupConn(conn, () => {
                    opened = true;
                    onReady(false);
                });
            });
            this.peer.on('error', (err) => {
                if (!opened) {
                    onError('接続エラー（ホストが部屋を立てていない可能性があります）: ' + err.type);
                }
            });
        }
    },

    _setupConn(conn, onOpenCallback) {
        this.conn = conn;
        conn.on('open', () => {
            if (this.onStatusChange) this.onStatusChange(`接続中: ${this.roomName}`, 'connected');
            if (this.onLog) this.onLog('sys', `相手と接続しました！（合言葉: ${this.roomName}）`);
            if (onOpenCallback) onOpenCallback(false);
            if (this.onConnected) this.onConnected();
        });
        conn.on('data', (msg) => {
            if (this.onMessage) this.onMessage(msg);
        });
        conn.on('close', () => {
            if (this.conn === conn) {
                this.conn = null;
            }
            if (this.onStatusChange) {
                this.onStatusChange(this.role === 'host' ? '準備部屋（相手待ち）' : '切断されました', '');
            }
            if (this.onLog) this.onLog('sys', '対戦相手との接続が切れました。');
            if (this.onDisconnected) this.onDisconnected();
        });
    },

    send(payload) {
        if (this.mode === 'peerjs' && this.conn && this.conn.open) {
            this.conn.send(payload);
        }
        // 将来ここに Firebase 送信処理を追加するだけで二重化可能
    },

    disconnect() {
        if (this.conn) {
            try { this.conn.close(); } catch (e) {}
            this.conn = null;
        }
        if (this.peer) {
            try { this.peer.destroy(); } catch (e) {}
            this.peer = null;
        }
        this.role = null;
        this.roomName = '';
        this.mode = 'solo';
    }
};
