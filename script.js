(() => {
  // ========== State ==========
  let peer = null;
  let conn = null;
  let isHost = false;
  let roomId = null;
  let isPlaying = false;
  let isSeeking = false;
  let mediaMode = 'video'; // 'video' | 'audio'
  let myName = 'من';
  const SYNC_THRESHOLD = 0.45;

  // ========== DOM ==========
  const $ = (id) => document.getElementById(id);
  const connectionPanel = $('connection-panel');
  const mainPanel = $('main-panel');
  const roomInfo = $('room-info');
  const roomCodeEl = $('room-code');
  const shareLinkEl = $('share-link');
  const statusEl = $('status');
  const connStatus = $('conn-status');
  const roleBadge = $('role-badge');
  const video = $('video');
  const audio = $('audio');
  const videoContainer = $('video-container');
  const audioContainer = $('audio-container');
  const videoOverlay = $('video-overlay');
  const progress = $('progress');
  const currentTimeEl = $('current-time');
  const durationEl = $('duration');
  const btnPlay = $('btn-play');
  const iconPlay = btnPlay.querySelector('.icon-play');
  const iconPause = btnPlay.querySelector('.icon-pause');
  const visualizer = $('visualizer');
  const trackTitle = $('track-title');
  const trackStatus = $('track-status');
  const mediaUrlInput = $('media-url');
  const chatMessages = $('chat-messages');
  const chatInput = $('chat-input');
  const toastEl = $('toast');

  function getMedia() {
    return mediaMode === 'video' ? video : audio;
  }

  // ========== Utils ==========
  function showToast(msg, duration = 2500) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    setTimeout(() => toastEl.classList.add('hidden'), duration);
  }

  function formatTime(sec) {
    if (!isFinite(sec) || isNaN(sec)) return '۰:۰۰';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return toPersianNum(`${m}:${s.toString().padStart(2, '0')}`);
  }

  function toPersianNum(str) {
    return String(str).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
  }

  function generateRoomId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let id = '';
    for (let i = 0; i < 6; i++) id += chars[Math.floor(Math.random() * chars.length)];
    return id;
  }

  function getShareLink(id) {
    const url = new URL(window.location.href);
    url.searchParams.set('room', id);
    return url.toString();
  }

  // ========== PeerJS ==========
  function initPeer(id = null) {
    return new Promise((resolve, reject) => {
      const options = {
        debug: 1,
        config: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' }
          ]
        }
      };
      peer = id ? new Peer(id, options) : new Peer(options);

      peer.on('open', (assignedId) => {
        roomId = assignedId;
        resolve(assignedId);
      });

      peer.on('error', (err) => {
        console.error('Peer error:', err);
        if (err.type === 'unavailable-id') {
          showToast('این کد اتاق قبلاً استفاده شده.');
          reject(err);
        } else if (err.type === 'peer-unavailable') {
          showToast('اتاق پیدا نشد یا دوست آفلاین است.');
          statusEl.textContent = 'اتصال برقرار نشد';
          statusEl.className = 'status error';
        } else {
          showToast('خطا در اتصال: ' + (err.type || 'unknown'));
        }
      });

      peer.on('disconnected', () => peer.reconnect());

      peer.on('connection', (incoming) => {
        if (conn && conn.open) {
          incoming.close();
          return;
        }
        setupConnection(incoming);
      });
    });
  }

  function setupConnection(connection) {
    conn = connection;
    conn.on('open', () => onConnected());
    conn.on('data', (data) => handleRemoteData(data));
    conn.on('close', () => onDisconnected());
    conn.on('error', (err) => {
      console.error('Conn error', err);
      showToast('خطا در ارتباط با دوست');
    });
  }

  function onConnected() {
    statusEl.textContent = 'متصل شدید! 🎉';
    statusEl.className = 'status connected';
    connStatus.textContent = 'متصل';
    roleBadge.textContent = isHost ? 'میزبان' : 'مهمان';
    connectionPanel.classList.add('hidden');
    mainPanel.classList.remove('hidden');
    if (!isHost) {
      trackStatus.textContent = 'در انتظار مدیا از میزبان...';
      videoOverlay.querySelector('span').textContent = 'در انتظار فیلم از میزبان...';
    }
    showToast(isHost ? 'دوست به اتاق پیوست!' : 'به اتاق متصل شدید!');
    addSystemMessage('اتصال برقرار شد. می‌تونید چت کنید و با هم تماشا کنید.');
  }

  function onDisconnected() {
    connStatus.textContent = 'قطع شده';
    connStatus.style.background = 'rgba(248,113,113,0.2)';
    connStatus.style.color = 'var(--danger)';
    showToast('ارتباط قطع شد');
    const m = getMedia();
    if (!m.paused) {
      m.pause();
      isPlaying = false;
      updatePlayUI();
    }
    addSystemMessage('ارتباط قطع شد.');
  }

  // ========== Messaging ==========
  function send(data) {
    if (conn && conn.open) {
      try { conn.send(data); } catch (e) { console.warn('Send failed', e); }
    }
  }

  function handleRemoteData(data) {
    if (!data || !data.type) return;
    switch (data.type) {
      case 'play':
        syncPlay(data.time);
        break;
      case 'pause':
        syncPause(data.time);
        break;
      case 'seek':
        syncSeek(data.time);
        break;
      case 'load':
        if (data.mode) setMediaMode(data.mode, false);
        loadMedia(data.url, data.title || 'مدیا مشترک', false);
        break;
      case 'mode':
        setMediaMode(data.mode, false);
        break;
      case 'sync-request':
        if (isHost) {
          const m = getMedia();
          send({
            type: 'sync-response',
            time: m.currentTime,
            playing: !m.paused,
            url: m.src || null,
            title: mediaMode === 'audio' ? trackTitle.textContent : 'فیلم مشترک',
            mode: mediaMode
          });
        }
        break;
      case 'sync-response':
        if (data.mode && data.mode !== mediaMode) setMediaMode(data.mode, false);
        if (data.url && getMedia().src !== data.url) {
          loadMedia(data.url, data.title || 'مدیا مشترک', false).then(() => applySyncState(data));
        } else {
          applySyncState(data);
        }
        break;
      case 'chat':
        addChatMessage(data.text, data.name || 'دوست', false);
        break;
    }
  }

  function applySyncState(data) {
    const m = getMedia();
    if (typeof data.time === 'number') {
      const diff = Math.abs(m.currentTime - data.time);
      if (diff > SYNC_THRESHOLD) m.currentTime = data.time;
    }
    if (data.playing && m.paused) {
      m.play().catch(() => {});
      isPlaying = true;
      updatePlayUI();
    } else if (!data.playing && !m.paused) {
      m.pause();
      isPlaying = false;
      updatePlayUI();
    }
  }

  // ========== Playback Sync ==========
  function syncPlay(time) {
    const m = getMedia();
    if (typeof time === 'number' && Math.abs(m.currentTime - time) > SYNC_THRESHOLD) {
      m.currentTime = time;
    }
    m.play().catch(e => console.warn('Play blocked', e));
    isPlaying = true;
    updatePlayUI();
  }

  function syncPause(time) {
    const m = getMedia();
    if (typeof time === 'number') m.currentTime = time;
    m.pause();
    isPlaying = false;
    updatePlayUI();
  }

  function syncSeek(time) {
    if (typeof time === 'number') getMedia().currentTime = time;
  }

  function togglePlay() {
    const m = getMedia();
    if (!m.src) {
      showToast('ابتدا لینک مدیا را بارگذاری کنید');
      return;
    }
    if (m.paused) {
      const t = m.currentTime;
      m.play().then(() => {
        isPlaying = true;
        updatePlayUI();
        send({ type: 'play', time: t });
      }).catch(() => {
        showToast('پخش مسدود شد. روی صفحه کلیک کنید و دوباره تلاش کنید.');
      });
    } else {
      const t = m.currentTime;
      m.pause();
      isPlaying = false;
      updatePlayUI();
      send({ type: 'pause', time: t });
    }
  }

  function updatePlayUI() {
    if (isPlaying) {
      iconPlay.classList.add('hidden');
      iconPause.classList.remove('hidden');
      if (mediaMode === 'audio') visualizer.classList.add('playing');
    } else {
      iconPlay.classList.remove('hidden');
      iconPause.classList.add('hidden');
      visualizer.classList.remove('playing');
    }
  }

  function requestSync() {
    if (conn && conn.open) {
      send({ type: 'sync-request' });
      showToast('درخواست همگام‌سازی ارسال شد');
    }
  }

  // ========== Media Mode ==========
  function setMediaMode(mode, broadcast = true) {
    mediaMode = mode;
    const videoBtn = $('type-video');
    const audioBtn = $('type-audio');
    if (mode === 'video') {
      videoBtn.classList.add('active');
      audioBtn.classList.remove('active');
      videoContainer.classList.remove('hidden');
      audioContainer.classList.add('hidden');
      mediaUrlInput.placeholder = 'لینک مستقیم فیلم (mp4, webm)...';
    } else {
      audioBtn.classList.add('active');
      videoBtn.classList.remove('active');
      videoContainer.classList.add('hidden');
      audioContainer.classList.remove('hidden');
      mediaUrlInput.placeholder = 'لینک مستقیم آهنگ (mp3, ogg, wav)...';
    }
    // pause previous
    video.pause();
    audio.pause();
    isPlaying = false;
    updatePlayUI();
    if (broadcast) send({ type: 'mode', mode });
  }

  // ========== Load Media ==========
  async function loadMedia(url, title = 'مدیا مشترک', broadcast = true) {
    if (!url) return;
    const m = getMedia();
    try {
      m.src = url;
      m.load();

      if (mediaMode === 'audio') {
        trackTitle.textContent = title || extractTitle(url);
        trackStatus.textContent = 'در حال بارگذاری...';
      } else {
        videoOverlay.querySelector('span').textContent = 'در حال بارگذاری...';
        videoOverlay.classList.remove('hidden');
      }

      await new Promise((resolve, reject) => {
        const onReady = () => {
          m.removeEventListener('canplay', onReady);
          m.removeEventListener('error', onError);
          resolve();
        };
        const onError = () => {
          m.removeEventListener('canplay', onReady);
          m.removeEventListener('error', onError);
          reject(new Error('load failed'));
        };
        m.addEventListener('canplay', onReady);
        m.addEventListener('error', onError);
        setTimeout(() => reject(new Error('timeout')), 20000);
      });

      if (mediaMode === 'audio') {
        trackStatus.textContent = 'آماده پخش';
      } else {
        videoOverlay.classList.add('hidden');
      }
      durationEl.textContent = formatTime(m.duration);
      progress.max = m.duration || 100;

      if (broadcast) {
        send({
          type: 'load',
          url,
          title: mediaMode === 'audio' ? trackTitle.textContent : 'فیلم مشترک',
          mode: mediaMode
        });
      }
      showToast(mediaMode === 'video' ? 'فیلم بارگذاری شد' : 'آهنگ بارگذاری شد');
    } catch (e) {
      console.error(e);
      if (mediaMode === 'audio') trackStatus.textContent = 'خطا در بارگذاری';
      else {
        videoOverlay.querySelector('span').textContent = 'خطا در بارگذاری فیلم';
        videoOverlay.classList.remove('hidden');
      }
      showToast('نتوانستیم مدیا را بارگذاری کنیم. لینک مستقیم و بدون محدودیت CORS لازم است.');
    }
  }

  function extractTitle(url) {
    try {
      const name = url.split('/').pop().split('?')[0];
      return decodeURIComponent(name) || 'مدیا مشترک';
    } catch {
      return 'مدیا مشترک';
    }
  }

  // ========== Chat ==========
  function addChatMessage(text, name, isMe) {
    const welcome = chatMessages.querySelector('.chat-welcome');
    if (welcome) welcome.remove();

    const div = document.createElement('div');
    div.className = 'msg ' + (isMe ? 'me' : 'other');
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = name;
    const body = document.createElement('div');
    body.textContent = text;
    div.appendChild(meta);
    div.appendChild(body);
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function addSystemMessage(text) {
    const div = document.createElement('div');
    div.className = 'chat-welcome';
    div.style.padding = '8px';
    div.textContent = text;
    chatMessages.appendChild(div);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function sendChat() {
    const text = chatInput.value.trim();
    if (!text) return;
    if (!conn || !conn.open) {
      showToast('ابتدا به اتاق متصل شوید');
      return;
    }
    addChatMessage(text, myName, true);
    send({ type: 'chat', text, name: myName });
    chatInput.value = '';
  }

  // ========== Events ==========
  $('btn-create').addEventListener('click', async () => {
    try {
      const id = generateRoomId();
      await initPeer(id);
      isHost = true;
      roomCodeEl.textContent = id;
      shareLinkEl.value = getShareLink(id);
      roomInfo.classList.remove('hidden');
      statusEl.textContent = 'در انتظار اتصال دوست...';
      statusEl.className = 'status waiting';
      showToast('اتاق ساخته شد! کد را برای دوستت بفرست');
    } catch (e) { console.error(e); }
  });

  $('btn-join').addEventListener('click', async () => {
    const code = $('room-input').value.trim().toUpperCase();
    if (!code || code.length < 4) {
      showToast('کد اتاق معتبر وارد کنید');
      return;
    }
    try {
      await initPeer();
      isHost = false;
      roomId = code;
      roomCodeEl.textContent = code;
      shareLinkEl.value = getShareLink(code);
      roomInfo.classList.remove('hidden');
      statusEl.textContent = 'در حال اتصال...';
      statusEl.className = 'status waiting';

      const connection = peer.connect(code, { reliable: true });
      setupConnection(connection);

      setTimeout(() => {
        if (!conn || !conn.open) {
          statusEl.textContent = 'اتصال برقرار نشد. کد را بررسی کنید.';
          statusEl.className = 'status error';
        }
      }, 12000);
    } catch (e) { console.error(e); }
  });

  $('btn-copy').addEventListener('click', () => {
    navigator.clipboard.writeText(roomCodeEl.textContent).then(() => showToast('کد کپی شد'));
  });
  $('btn-copy-link').addEventListener('click', () => {
    navigator.clipboard.writeText(shareLinkEl.value).then(() => showToast('لینک کپی شد'));
  });

  $('type-video').addEventListener('click', () => setMediaMode('video', true));
  $('type-audio').addEventListener('click', () => setMediaMode('audio', true));

  $('btn-load').addEventListener('click', () => {
    const url = mediaUrlInput.value.trim();
    if (!url) {
      showToast('لینک را وارد کنید');
      return;
    }
    loadMedia(url, extractTitle(url), true);
  });

  btnPlay.addEventListener('click', togglePlay);
  $('btn-sync').addEventListener('click', requestSync);

  progress.addEventListener('input', () => { isSeeking = true; });
  progress.addEventListener('change', () => {
    const t = parseFloat(progress.value);
    getMedia().currentTime = t;
    send({ type: 'seek', time: t });
    isSeeking = false;
  });

  $('volume').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    video.volume = v;
    audio.volume = v;
  });

  // Media timeupdate
  function bindMediaEvents(m) {
    m.addEventListener('timeupdate', () => {
      if (!isSeeking && mediaMode === (m === video ? 'video' : 'audio')) {
        progress.value = m.currentTime;
        currentTimeEl.textContent = formatTime(m.currentTime);
      }
    });
    m.addEventListener('ended', () => {
      isPlaying = false;
      updatePlayUI();
      send({ type: 'pause', time: m.duration });
    });
    m.addEventListener('play', () => { isPlaying = true; updatePlayUI(); });
    m.addEventListener('pause', () => { isPlaying = false; updatePlayUI(); });
  }
  bindMediaEvents(video);
  bindMediaEvents(audio);

  // Chat
  $('btn-send').addEventListener('click', sendChat);
  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat();
  });

  document.querySelectorAll('.emoji-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      chatInput.value += btn.dataset.emoji;
      chatInput.focus();
    });
  });

  // Auto-join from URL
  window.addEventListener('load', () => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room');
    if (room) {
      $('room-input').value = room.toUpperCase();
      showToast('کد اتاق از لینک خوانده شد. روی «ورود به اتاق» کلیک کنید');
    }
  });

  // Soft sync from host
  setInterval(() => {
    if (isHost && conn && conn.open && isPlaying) {
      send({ type: 'seek', time: getMedia().currentTime });
    }
  }, 9000);
})();
