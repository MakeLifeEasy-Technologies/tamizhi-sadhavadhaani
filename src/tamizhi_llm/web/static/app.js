const $ = (selector) => document.querySelector(selector);
const chatView = $('#chat-view');
const trainView = $('#train-view');
const conversation = $('#conversation');
const welcome = $('#welcome');
const input = $('#message-input');
const sendButton = $('#send-button');
const toast = $('#toast');
const historyList = $('#history-list');
let activeConversationId = null;
let attachedDocuments = [];
let authMode = 'local';
let authView = 'login';
const hostedMode = window.TAMIZHI_WORKERS_AI === true;
const hostedHistoryKey = 'tamizhi-workers-ai-history';

if (hostedMode) {
  document.body.classList.add('hosted-mode');
  $('.local-tag').textContent = 'CLOUD AI';
  $('#document-input').accept = '.pdf,.docx,.txt,.md,.markdown,.html,.htm,.csv,.rtf,.xlsx,.pptx';
  $('#auth-username-label').textContent = 'Email';
  $('#auth-username').type = 'email';
  $('#auth-username').name = 'email';
  $('#auth-username').autocomplete = 'email';
  $('#auth-username').removeAttribute('minlength');
  $('#auth-username').removeAttribute('maxlength');
} else {
  $('#account-action').classList.add('hidden');
  $('#api-token-settings').classList.add('hidden');
}

function readHostedConversations() {
  const saved = localStorage.getItem(hostedHistoryKey);
  if (!saved) return [];
  const conversations = JSON.parse(saved);
  if (!Array.isArray(conversations)) throw new Error('Saved chat history is invalid.');
  return conversations;
}

function saveHostedConversation(conversation) {
  const conversations = readHostedConversations().filter((item) => item.id !== conversation.id);
  conversations.unshift(conversation);
  localStorage.setItem(hostedHistoryKey, JSON.stringify(conversations.slice(0, 30)));
}

function showAuthError(message) {
  const error = $('#auth-error');
  error.textContent = message;
  error.classList.remove('hidden');
  $('#auth-status').classList.add('hidden');
}

function showAuthStatus(message) {
  const status = $('#auth-status');
  status.textContent = message;
  status.classList.remove('hidden');
  $('#auth-error').classList.add('hidden');
}

async function apiFetch(url, options = {}) {
  return fetch(url, options);
}

function setAuthView(view) {
  authView = view;
  const signup = view === 'signup';
  const recovery = view === 'recover';
  const updatePassword = view === 'update-password';
  const content = {
    login: ['Welcome back', 'Sign in to continue to your conversations.', 'TAMIL AI WORKSPACE', 'Sign in'],
    signup: ['Create your account', 'Create an account to save your chats and profile.', 'YOUR PRIVATE TAMIL AI WORKSPACE', 'Create account'],
    recover: ['Reset your password', 'We will email you a link to reset your password.', 'ACCOUNT RECOVERY', 'Send reset link'],
    'update-password': ['Choose a new password', 'Set a new password for your Tamizhi account.', 'ACCOUNT RECOVERY', 'Update password'],
  }[view];
  $('#auth-title').textContent = content[0];
  $('#auth-copy').textContent = content[1];
  $('#auth-eyebrow').textContent = content[2];
  $('#auth-submit').textContent = content[3];
  $('#signup-name-row').classList.toggle('hidden', !signup);
  $('#auth-display-name').required = signup;
  $('#auth-email-row').classList.toggle('hidden', updatePassword);
  $('#auth-username').required = !updatePassword;
  $('#auth-username').disabled = updatePassword;
  $('#auth-password-row').classList.toggle('hidden', recovery);
  $('#auth-password').required = !recovery;
  $('#auth-password').autocomplete = signup || updatePassword ? 'new-password' : 'current-password';
  $('#password-confirm-row').classList.toggle('hidden', !updatePassword);
  $('#auth-password-confirm').required = updatePassword;
  $('#auth-switch-row').classList.toggle('hidden', updatePassword);
  $('#auth-switch-copy').textContent = signup
    ? 'Already have an account?'
    : recovery ? 'Remembered your password?' : 'New here?';
  $('#auth-switch').textContent = signup || recovery ? 'Sign in' : 'Create an account';
  $('#auth-forgot-row').classList.toggle('hidden', !hostedMode || view !== 'login');
  $('#auth-error').classList.add('hidden');
  $('#auth-status').classList.add('hidden');
}

function openAuth(view = 'login') {
  setAuthView(view);
  if (hostedMode) document.body.classList.add('auth-open');
}

async function enterD1Session(data) {
  if (!data?.authenticated) throw new Error(data.detail || 'Could not verify your account.');
  const previousMode = authMode;
  authMode = 'd1';
  $('#auth-password').value = '';
  $('#auth-password-confirm').value = '';
  enterApp(data.user, data.mode, previousMode);
}

function enterApp(user, mode, previousMode = authMode) {
  if (
    hostedMode &&
    previousMode !== mode &&
    ['worker', 'd1'].includes(previousMode) &&
    ['worker', 'd1'].includes(mode)
  ) {
    activeConversationId = null;
    attachedDocuments = [];
    clearMessages();
    welcome.classList.remove('hidden');
  }
  authMode = mode;
  const generationMode = $('#generation-mode');
  generationMode.classList.toggle('hidden', !(hostedMode && mode === 'd1'));
  generationMode.value = 'chat';
  updateGenerationMode();
  document.body.classList.add('signed-in');
  document.body.classList.remove('auth-open');
  const isGuest = mode === 'worker';
  $('#profile-name').textContent = isGuest ? 'Guest mode' : user.display_name || user.username;
  const managed = mode === 'proxy' || isGuest;
  $('#profile-handle').textContent = mode === 'worker'
    ? 'Chats stay in this browser'
    : mode === 'proxy' ? 'Managed sign-in' : user.email || user.username;
  $('#profile-avatar').textContent = isGuest
    ? 'G'
    : (user.display_name || user.username || 'த').trim().slice(0, 1).toUpperCase();
  $('#profile-username').value = user.username;
  $('#profile-display-name').value = user.display_name || user.username;
  $('#profile-display-name').readOnly = managed;
  $('#profile-save').classList.toggle('hidden', managed);
  $('#sign-out').classList.toggle('hidden', managed);
  $('#profile-eyebrow').textContent = isGuest ? 'GUEST MODE' : 'YOUR ACCOUNT';
  $('#profile-title').textContent = isGuest ? 'Guest session' : 'Profile';
  $('#guest-account-message').classList.toggle('hidden', !isGuest);
  $('#guest-account-actions').classList.toggle('hidden', !isGuest);
  $('#profile-account-fields').classList.toggle('hidden', isGuest);
  $('#guest-close').classList.toggle('hidden', !isGuest);
  $('#account-action').textContent = isGuest ? 'Sign in' : 'Account';
  $('.sidebar-note').textContent = isGuest
    ? 'Guest chats stay in this browser.'
    : 'Private chats are saved to your account.';
  $('#profile-open').setAttribute(
    'aria-label',
    isGuest ? 'Guest session and account options' : 'Open profile',
  );
  refreshStatus();
  refreshConversations();
}

async function checkSession() {
  if (hostedMode) {
    setAuthView('login');
    const hasResetToken = Boolean(new URL(window.location.href).searchParams.get('token'));
    if (hasResetToken) {
      openAuth('update-password');
    }
    try {
      const response = await fetch('/api/auth/session');
      const data = await response.json();
      if (response.ok && data.authenticated) enterApp(data.user, data.mode);
      else {
        document.body.classList.remove('signed-in');
        if (!hasResetToken) setAuthView('login');
      }
    } catch (error) {
      console.error('Could not restore the D1 session', error);
      document.body.classList.remove('signed-in');
      if (!hasResetToken) showAuthError('Could not connect to the Tamizhi server.');
    }
    return;
  }
  try {
    const response = await fetch('/api/auth/session');
    const data = await response.json();
    if (data.authenticated) enterApp(data.user, data.mode);
    else {
      document.body.classList.remove('signed-in');
      setAuthView('login');
    }
  } catch (_) {
    showAuthError('Could not connect to the Tamizhi server.');
  }
}

$('#auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#auth-submit').disabled = true;
  $('#auth-error').classList.add('hidden');
  $('#auth-status').classList.add('hidden');
  if (hostedMode) {
    try {
      const email = $('#auth-username').value.trim().toLowerCase();
      const password = $('#auth-password').value;
      if (authView === 'signup') {
        const response = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            display_name: $('#auth-display-name').value.trim(),
          }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Could not create your account.');
        await enterD1Session(data);
      } else if (authView === 'login') {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Could not sign in.');
        await enterD1Session(data);
      } else if (authView === 'recover') {
        const response = await fetch('/api/auth/recover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Could not send the reset link.');
        showAuthStatus('If an account exists for this email, a password reset link is on its way.');
      } else if (authView === 'update-password') {
        if (password !== $('#auth-password-confirm').value) {
          throw new Error('The passwords do not match.');
        }
        const token = new URL(window.location.href).searchParams.get('token');
        if (!token) throw new Error('This password reset link is invalid.');
        const response = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, password }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.detail || 'Could not update your password.');
        await enterD1Session(data);
        window.history.replaceState({}, '', '/');
      }
    } catch (error) {
      showAuthError(error.message || 'Could not complete the sign-in request.');
    } finally {
      $('#auth-submit').disabled = false;
    }
    return;
  }
  const payload = {
    username: $('#auth-username').value,
    password: $('#auth-password').value,
  };
  if (authView === 'signup') payload.display_name = $('#auth-display-name').value;
  try {
    const response = await fetch(`/api/auth/${authView}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not sign in');
    $('#auth-password').value = '';
    enterApp(data.user, data.mode);
  } catch (error) {
    showAuthError(error.message);
  } finally {
    $('#auth-submit').disabled = false;
  }
});

$('#auth-switch').addEventListener('click', () => {
  setAuthView(authView === 'signup' || authView === 'recover' ? 'login' : 'signup');
});
$('#auth-forgot').addEventListener('click', () => setAuthView('recover'));

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 3500);
}

async function loadApiTokens() {
  $('#api-base-url').textContent = `${window.location.origin}/v1`;
  const list = $('#api-token-list');
  list.textContent = 'Loading tokens…';
  try {
    const response = await apiFetch('/api/tokens');
    const tokens = await response.json();
    if (!response.ok) throw new Error(tokens.detail || 'Could not load API tokens');
    list.replaceChildren();
    if (!tokens.length) {
      list.textContent = 'No API tokens yet.';
      return;
    }
    for (const token of tokens) {
      const entry = document.createElement('div');
      entry.className = 'api-token-entry';
      const details = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = token.name;
      const status = token.revoked_at
        ? 'Revoked'
        : Date.parse(token.expires_at) <= Date.now() ? 'Expired' : `Expires ${new Date(token.expires_at).toLocaleString()}`;
      const meta = document.createElement('small');
      meta.textContent = `${token.token_prefix}… · ${status}${token.last_used_at ? ` · Last used ${new Date(token.last_used_at).toLocaleString()}` : ''}`;
      details.append(name, meta);
      entry.append(details);
      if (!token.revoked_at && Date.parse(token.expires_at) > Date.now()) {
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.textContent = 'Revoke';
        revoke.addEventListener('click', () => revokeApiToken(token.id));
        entry.append(revoke);
      }
      list.append(entry);
    }
  } catch (error) {
    list.textContent = error.message;
  }
}

async function createApiToken() {
  const button = $('#api-token-create');
  button.disabled = true;
  try {
    const response = await apiFetch('/api/tokens', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('#api-token-name').value, duration_hours: Number($('#api-token-duration').value) }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not create API token');
    $('#api-token-value').value = data.token;
    $('#api-token-created').classList.remove('hidden');
    $('#api-token-name').value = '';
    await loadApiTokens();
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
}

async function revokeApiToken(id) {
  if (!window.confirm('Revoke this API token? Agents using it will stop working.')) return;
  try {
    const response = await apiFetch(`/api/tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not revoke API token');
    await loadApiTokens();
    notify('API token revoked');
  } catch (error) {
    notify(error.message);
  }
}

$('#api-token-create').addEventListener('click', createApiToken);
$('#api-token-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#api-token-value').value);
    notify('Token copied');
  } catch {
    $('#api-token-value').select();
    notify('Select and copy the token');
  }
});

function setView(view) {
  const training = view === 'train';
  chatView.classList.toggle('hidden', training);
  trainView.classList.toggle('hidden', !training);
  document.querySelectorAll('.side-link').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
  });
  updateConversationDownloadButton();
}

function showGeneratedMedia(bubble, type, id) {
  const url = `/api/media/${encodeURIComponent(id)}`;
  const caption = document.createElement('p');
  caption.textContent = type === 'image' ? 'Generated image' : 'Generated video';
  bubble.replaceChildren(caption);
  if (type === 'image') {
    const image = document.createElement('img');
    image.className = 'generated-media';
    image.alt = 'AI-generated image';
    image.src = url;
    bubble.append(image);
  } else {
    const video = document.createElement('video');
    video.className = 'generated-media';
    video.controls = true;
    video.preload = 'metadata';
    video.src = url;
    bubble.append(video);
  }
  const link = document.createElement('a');
  link.className = 'generated-media-link';
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Open or download';
  bubble.append(link);
}

async function watchMediaGeneration(id, bubble) {
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      const response = await apiFetch(`/api/media/jobs/${encodeURIComponent(id)}`);
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || 'Could not check the video job.');
      if (result.status === 'completed') {
        showGeneratedMedia(bubble, result.type, result.id);
        updateConversationDownloadButton();
        return;
      }
      if (result.status === 'failed') {
        bubble.textContent = 'Video generation failed. Please try again.';
        updateConversationDownloadButton();
        return;
      }
    }
    bubble.textContent = 'Video is still generating. Reopen this conversation to check again.';
  } catch (error) {
    bubble.textContent = `Video status check failed: ${error.message}`;
    notify(error.message);
  }
}

function addMessage(role, text) {
  welcome.classList.add('hidden');
  const row = document.createElement('div');
  row.className = `message ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  const mediaMatch = role === 'assistant'
    ? text.match(/^\[\[media:(pending|image|video):([0-9a-f-]{36})\]\]$/i)
    : null;
  if (mediaMatch?.[1] === 'pending') {
    bubble.textContent = 'Video is generating…';
    void watchMediaGeneration(mediaMatch[2], bubble);
  } else if (mediaMatch) {
    showGeneratedMedia(bubble, mediaMatch[1], mediaMatch[2]);
  } else {
    bubble.textContent = text;
  }
  row.append(bubble);
  conversation.append(row);
  conversation.scrollTop = conversation.scrollHeight;
  return bubble;
}

function downloadArtifact(text, filename) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateConversationDownloadButton() {
  const hasAssistantResponse = !chatView.classList.contains('hidden')
    && [...conversation.querySelectorAll('.message.assistant .bubble')]
      .some((bubble) => bubble.textContent.trim());
  $('#download-conversation').classList.toggle('hidden', !hasAssistantResponse);
}

function downloadConversation() {
  const entries = [...conversation.querySelectorAll('.message')].map((row) => {
    const bubble = row.querySelector('.bubble');
    const text = bubble?.textContent.trim();
    if (!text) return '';
    const role = row.classList.contains('user') ? 'You' : 'Tamizhi AI';
    return `## ${role}\n\n${text}`;
  }).filter(Boolean);
  if (!entries.length) return;

  const firstUserMessage = conversation.querySelector('.message.user .bubble')?.textContent.trim();
  const title = firstUserMessage?.replace(/\s+/g, ' ').slice(0, 60) || 'Tamizhi conversation';
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  const filename = `${slug || `conversation-${activeConversationId?.slice(0, 8) || 'draft'}`}.md`;
  downloadArtifact(`# ${title}\n\n${entries.join('\n\n---\n\n')}\n`, filename);
}

function renderAttachments() {
  const list = $('#attachment-list');
  list.replaceChildren();
  list.classList.toggle('hidden', !attachedDocuments.length || $('#generation-mode').value !== 'chat');
  attachedDocuments.forEach((attachedDocument, index) => {
    const chip = document.createElement('div');
    chip.className = 'attachment-chip';
    const name = document.createElement('span');
    name.textContent = attachedDocument.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Remove ${attachedDocument.name}`);
    remove.addEventListener('click', () => {
      attachedDocuments.splice(index, 1);
      renderAttachments();
    });
    chip.append(name, remove);
    list.append(chip);
  });
}

async function uploadDocuments(files) {
  for (const file of files) {
    if (attachedDocuments.length >= 3) {
      notify('Attach up to 3 documents per message.');
      break;
    }
    if (file.size > 10 * 1024 * 1024) {
      notify(`${file.name}: files must be 10 MB or smaller.`);
      continue;
    }
    if (hostedMode) {
      try {
        if (!window.TamizhiDocumentParsers?.extract) {
          throw new Error('Document support is not ready. Refresh the page and try again.');
        }
        const extracted = await window.TamizhiDocumentParsers.extract(file);
        const truncated = extracted.length > 20000;
        const text = extracted.slice(0, 20000);
        if (!text.trim()) {
          notify(`${file.name}: no readable text was found.`);
          continue;
        }
        attachedDocuments.push({ name: file.name, text });
        renderAttachments();
        if (truncated) notify(`${file.name}: only the first 20,000 characters will be used.`);
        continue;
      } catch (error) {
        notify(`${file.name}: ${error.message}`);
        continue;
      }
    }
    const formData = new FormData();
    formData.append('file', file);
    try {
      const response = await fetch('/api/documents/extract', { method: 'POST', body: formData });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || `Could not read ${file.name}`);
      if (attachedDocuments.some((item) => item.name === data.name && item.text === data.text)) {
        notify(`${data.name} is already attached.`);
        continue;
      }
      attachedDocuments.push(data);
      renderAttachments();
      if (data.truncated) notify(`${data.name}: only the first 20,000 characters will be used.`);
    } catch (error) {
      notify(error.message);
    }
  }
}

async function sendMessage(text) {
  const message = text.trim();
  if (!message) return;
  const generationType = $('#generation-mode').value;
  if (generationType !== 'chat') {
    await generateMedia(message, generationType);
    return;
  }
  const documents = attachedDocuments.slice();
  const visibleMessage = documents.length
    ? `${message}\n\nAttached: ${documents.map((document) => document.name).join(', ')}`
    : message;
  let hostedConversation = null;
  if (hostedMode && authMode === 'worker') {
    try {
      const conversations = readHostedConversations();
      hostedConversation = conversations.find((item) => item.id === activeConversationId) || {
        id: crypto.randomUUID(),
        title: message.replace(/\s+/g, ' ').slice(0, 80) || 'New chat',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        messages: [],
      };
      hostedConversation.messages.push({
        role: 'user',
        content: visibleMessage,
        created_at: new Date().toISOString(),
      });
      hostedConversation.messages = hostedConversation.messages.slice(-30);
      hostedConversation.updated_at = new Date().toISOString();
      activeConversationId = hostedConversation.id;
      saveHostedConversation(hostedConversation);
    } catch (error) {
      notify(`Could not save this chat in the browser: ${error.message}`);
      return;
    }
  }
  addMessage('user', visibleMessage);
  input.value = '';
  input.style.height = 'auto';
  sendButton.disabled = true;
  const responseBubble = addMessage('assistant', '');
  try {
    const response = await apiFetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        conversation_id: activeConversationId,
        documents,
        ...(hostedMode && authMode === 'worker'
          ? { history: hostedConversation.messages.slice(0, -1).slice(-12) }
          : {}),
      }),
    });
    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.detail || 'The request failed');
    }
    if (!response.body) throw new Error('This browser does not support streamed responses.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let completed = false;
    const consumeEvent = (block) => {
      let eventName = 'message';
      const dataLines = [];
      block.split(/\r?\n/).forEach((line) => {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      });
      if (!dataLines.length) return;
      const payload = JSON.parse(dataLines.join('\n'));
      if (eventName === 'conversation') {
        activeConversationId = payload.conversation_id;
      } else if (eventName === 'token') {
        responseBubble.textContent += payload.text;
        conversation.scrollTop = conversation.scrollHeight;
      } else if (eventName === 'error') {
        throw new Error(payload.message || 'The model request failed.');
      } else if (eventName === 'done') {
        completed = true;
        if (hostedConversation) {
          hostedConversation.messages.push({
            role: 'assistant',
            content: responseBubble.textContent,
            created_at: new Date().toISOString(),
          });
          hostedConversation.messages = hostedConversation.messages.slice(-30);
          hostedConversation.updated_at = new Date().toISOString();
          saveHostedConversation(hostedConversation);
        }
        updateConversationDownloadButton();
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value || new Uint8Array(), { stream: !done });
      let boundary;
      while ((boundary = pending.match(/\r?\n\r?\n/))) {
        const index = boundary.index;
        consumeEvent(pending.slice(0, index));
        pending = pending.slice(index + boundary[0].length);
      }
      if (done) break;
    }
    if (pending.trim()) consumeEvent(pending);
    if (!completed) throw new Error('The response stream ended before the model finished.');
  } catch (error) {
    responseBubble.textContent = responseBubble.textContent
      ? `${responseBubble.textContent}\n\n${error.message}`
      : error.message;
    notify(error.message);
  } finally {
    attachedDocuments = [];
    renderAttachments();
    await refreshConversations();
    sendButton.disabled = false;
    input.focus();
  }
}

async function generateMedia(prompt, type) {
  if (hostedMode && authMode !== 'd1') {
    notify('Sign in to generate media.');
    return;
  }
  if (attachedDocuments.length) {
    notify('Remove attached documents before generating media.');
    return;
  }
  input.value = '';
  input.style.height = 'auto';
  sendButton.disabled = true;
  addMessage('user', `Create ${type}: ${prompt}`);
  const responseBubble = addMessage(
    'assistant',
    type === 'image' ? 'Generating image…' : 'Submitting video request…',
  );
  try {
    const response = await apiFetch('/api/media/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type,
        prompt,
        conversation_id: activeConversationId,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || 'Media generation failed.');
    activeConversationId = result.conversation_id;
    if (result.status === 'completed') {
      showGeneratedMedia(responseBubble, result.type, result.id);
    } else {
      responseBubble.textContent = 'Video is generating…';
      void watchMediaGeneration(result.id, responseBubble);
    }
    updateConversationDownloadButton();
    await refreshConversations();
  } catch (error) {
    responseBubble.textContent = error.message;
    notify(error.message);
  } finally {
    sendButton.disabled = false;
    input.focus();
  }
}

function updateGenerationMode() {
  const mode = $('#generation-mode').value;
  $('#attach-button').classList.toggle('hidden', mode !== 'chat');
  $('#attachment-list').classList.toggle('hidden', mode !== 'chat' || !attachedDocuments.length);
  $('#composer-hint').textContent = mode === 'chat'
    ? 'Tamil or English · Enter to send'
    : 'Describe what you want to generate · Enter to send';
  input.placeholder = mode === 'image'
    ? 'Describe the image you want…'
    : mode === 'video' ? 'Describe the video you want…' : 'Message in Tamil, English, or Tanglish…';
}

async function refreshStatus() {
  try {
    const response = await apiFetch('/api/status');
    const status = await response.json();
    $('#generation-mode').querySelector('[value="image"]').disabled = !status.image_generation_enabled;
    $('#generation-mode').querySelector('[value="video"]').disabled = !status.video_generation_enabled;
    $('#model-dot').classList.toggle('ready', status.chat_model_available);
    $('#model-label').textContent = `Tamizhi AI · ${status.chat_model_available ? 'ready' : 'offline'}`;
    $('#data-state').textContent = status.training_data_ready ? 'Ready' : 'Missing';
    $('#data-state').classList.toggle('available', status.training_data_ready);
    $('#data-state').classList.toggle('missing', !status.training_data_ready);
    const training = status.training;
    $('#training-message').textContent = training.message;
    $('#training-status .status-dot').classList.toggle('ready', training.state === 'complete');
    $('#start-training').disabled = training.state === 'running' || !status.training_data_ready;
    const progress = training.total_steps ? Math.round((training.step / training.total_steps) * 100) : 0;
    $('#training-progress').value = progress;
    $('#training-progress').classList.toggle('hidden', training.total_steps === 0);
    if (training.state === 'running') {
      const loss = Number.isFinite(training.loss) ? ` · loss ${training.loss.toFixed(3)}` : '';
      $('#training-message').textContent = `Training ${training.step}/${training.total_steps}${loss}`;
    }
    if (training.error) $('#training-message').textContent = `${training.message}: ${training.error}`;
  } catch (_) {
    $('#model-label').textContent = 'Tamizhi AI · server unavailable';
  }
}

function clearMessages() {
  conversation.querySelectorAll('.message').forEach((message) => message.remove());
  updateConversationDownloadButton();
}

async function refreshConversations() {
  try {
    let data;
    if (hostedMode && authMode === 'worker') {
      data = readHostedConversations();
    } else {
      const response = await apiFetch('/api/conversations');
      data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not load chat history');
    }
    historyList.replaceChildren();
    if (!data.length) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'No saved chats yet';
      historyList.append(empty);
      return;
    }
    data.forEach((item) => {
      const entry = document.createElement('div');
      entry.className = 'history-entry';
      const openButton = document.createElement('button');
      openButton.className = 'history-item';
      openButton.textContent = item.title || 'New chat';
      openButton.classList.toggle('active', item.id === activeConversationId);
      openButton.addEventListener('click', () => loadConversation(item.id));
      const deleteButton = document.createElement('button');
      deleteButton.className = 'history-delete';
      deleteButton.textContent = '×';
      deleteButton.setAttribute('aria-label', `Delete ${item.title || 'chat'}`);
      deleteButton.addEventListener('click', () => deleteConversation(item.id));
      entry.append(openButton, deleteButton);
      historyList.append(entry);
    });
  } catch (error) {
    notify(error.message);
  }
}

async function loadConversation(id) {
  try {
    let data;
    if (hostedMode && authMode === 'worker') {
      data = readHostedConversations().find((item) => item.id === id);
      if (!data) throw new Error('Could not find this chat in browser storage.');
    } else {
      const response = await apiFetch(`/api/conversations/${encodeURIComponent(id)}`);
      data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not load this conversation');
    }
    activeConversationId = data.id;
    clearMessages();
    welcome.classList.add('hidden');
    data.messages.forEach((message) => {
      const attachmentNote = message.attachments?.length
        ? `\n\nAttached: ${message.attachments.join(', ')}`
        : '';
      addMessage(message.role, `${message.content}${attachmentNote}`);
    });
    updateConversationDownloadButton();
    attachedDocuments = [];
    renderAttachments();
    setView('chat');
    await refreshConversations();
  } catch (error) {
    notify(error.message);
  }
}

async function deleteConversation(id) {
  if (!window.confirm('Delete this saved conversation?')) return;
  try {
    if (hostedMode && authMode === 'worker') {
      const conversations = readHostedConversations().filter((item) => item.id !== id);
      localStorage.setItem(hostedHistoryKey, JSON.stringify(conversations));
    } else {
      const response = await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Could not delete this conversation');
    }
    if (activeConversationId === id) {
      activeConversationId = null;
      clearMessages();
      welcome.classList.remove('hidden');
    }
    await refreshConversations();
  } catch (error) {
    notify(error.message);
  }
}

const mobileNavToggle = $('#mobile-nav-toggle');
const navScrim = $('#nav-scrim');
const setMobileNav = (open) => {
  document.body.classList.toggle('nav-open', open);
  $('.main-panel').inert = open;
  mobileNavToggle.setAttribute('aria-expanded', String(open));
  mobileNavToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  if (open) $('#app-sidebar').querySelector('.new-chat').focus();
  else mobileNavToggle.focus();
};
mobileNavToggle.addEventListener('click', () => setMobileNav(mobileNavToggle.getAttribute('aria-expanded') !== 'true'));
navScrim.addEventListener('click', () => setMobileNav(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.body.classList.contains('nav-open')) setMobileNav(false);
});
document.querySelectorAll('.side-link').forEach((button) => button.addEventListener('click', () => {
  setView(button.dataset.view);
  if (window.matchMedia('(max-width: 760px)').matches) setMobileNav(false);
}));
$('#history-list').addEventListener('click', () => {
  if (document.body.classList.contains('nav-open')) setMobileNav(false);
});
$('#new-chat').addEventListener('click', () => {
  if (document.body.classList.contains('nav-open')) setMobileNav(false);
  activeConversationId = null;
  attachedDocuments = [];
  renderAttachments();
  clearMessages();
  welcome.classList.remove('hidden');
  setView('chat');
});
$('#download-conversation').addEventListener('click', downloadConversation);
$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage(input.value);
});
$('#generation-mode').addEventListener('change', updateGenerationMode);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage(input.value);
  }
});
input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
});
document.querySelectorAll('.suggestion').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.prompt)));
$('#attach-button').addEventListener('click', () => $('#document-input').click());
$('#document-input').addEventListener('change', async (event) => {
  await uploadDocuments([...event.target.files]);
  event.target.value = '';
});
$('#profile-open').addEventListener('click', () => {
  if (document.body.classList.contains('nav-open')) setMobileNav(false);
  $('#profile-dialog').showModal();
  if (hostedMode && authMode === 'd1') loadApiTokens();
});
$('#profile-close').addEventListener('click', () => $('#profile-dialog').close());
$('#guest-close').addEventListener('click', () => $('#profile-dialog').close());
$('#auth-close').addEventListener('click', () => document.body.classList.remove('auth-open'));
$('#account-action').addEventListener('click', () => {
  if (authMode === 'd1') $('#profile-dialog').showModal();
  else openAuth('login');
});
$('#guest-sign-in').addEventListener('click', () => {
  $('#profile-dialog').close();
  openAuth('login');
});
$('#guest-sign-up').addEventListener('click', () => {
  $('#profile-dialog').close();
  openAuth('signup');
});
$('#profile-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const response = await apiFetch('/api/profile', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_name: $('#profile-display-name').value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not update profile');
    enterApp(data, authMode);
    $('#profile-dialog').close();
    notify('Profile updated');
  } catch (error) {
    notify(error.message);
  }
});
$('#sign-out').addEventListener('click', async () => {
  if (hostedMode && authMode === 'd1') {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } else if (!hostedMode) {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  }
  $('#profile-dialog').close();
  document.body.classList.remove('signed-in');
  activeConversationId = null;
  setAuthView('login');
});
$('#start-training').addEventListener('click', async () => {
  const steps = Number($('#steps-input').value);
  if (!Number.isInteger(steps) || steps < 1 || steps > 100000) {
    notify('Enter a number of steps from 1 to 100000.');
    return;
  }
  $('#start-training').disabled = true;
  try {
    const response = await apiFetch('/api/train', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not start training');
    notify('Training started. You can watch loss updates in the terminal.');
    refreshStatus();
  } catch (error) {
    notify(error.message);
    $('#start-training').disabled = false;
  }
});
checkSession();
if (!hostedMode) {
  window.setInterval(() => {
    if (document.body.classList.contains('signed-in')) refreshStatus();
  }, 2500);
}
