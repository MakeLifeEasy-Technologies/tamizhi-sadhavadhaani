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

function showAuthError(message) {
  const error = $('#auth-error');
  error.textContent = message;
  error.classList.remove('hidden');
}

function setAuthView(view) {
  authView = view;
  const signup = view === 'signup';
  $('#auth-title').textContent = signup ? 'Create your account' : 'Welcome back';
  $('#auth-copy').textContent = signup
    ? 'Create a private account for your chats and profile.'
    : 'Sign in to continue to your conversations.';
  $('#auth-eyebrow').textContent = signup ? 'YOUR PRIVATE TAMIL AI WORKSPACE' : 'TAMIL AI WORKSPACE';
  $('#auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  $('#signup-name-row').classList.toggle('hidden', !signup);
  $('#auth-display-name').required = signup;
  $('#auth-password').autocomplete = signup ? 'new-password' : 'current-password';
  $('#auth-switch-row').innerHTML = signup
    ? 'Already have an account? <button type="button" id="auth-switch">Sign in</button>'
    : 'New here? <button type="button" id="auth-switch">Create an account</button>';
  $('#auth-switch').addEventListener('click', () => setAuthView(signup ? 'login' : 'signup'));
  $('#auth-error').classList.add('hidden');
}

function enterApp(user, mode) {
  authMode = mode;
  document.body.classList.add('signed-in');
  $('#profile-name').textContent = user.display_name || user.username;
  $('#profile-handle').textContent = mode === 'proxy' ? 'Managed sign-in' : `@${user.username}`;
  $('#profile-avatar').textContent = (user.display_name || user.username || 'த').trim().slice(0, 1).toUpperCase();
  $('#profile-username').value = user.username;
  $('#profile-display-name').value = user.display_name || user.username;
  $('#profile-display-name').readOnly = mode === 'proxy';
  $('#profile-save').classList.toggle('hidden', mode === 'proxy');
  $('#sign-out').classList.toggle('hidden', mode === 'proxy');
  refreshStatus();
  refreshConversations();
}

async function checkSession() {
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
  const payload = {
    username: $('#auth-username').value,
    password: $('#auth-password').value,
  };
  if (authView === 'signup') payload.display_name = $('#auth-display-name').value;
  $('#auth-submit').disabled = true;
  $('#auth-error').classList.add('hidden');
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

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 3500);
}

function setView(view) {
  const training = view === 'train';
  chatView.classList.toggle('hidden', training);
  trainView.classList.toggle('hidden', !training);
  document.querySelectorAll('.side-link').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
  });
}

function addMessage(role, text, { allowDownload = false } = {}) {
  welcome.classList.add('hidden');
  const row = document.createElement('div');
  row.className = `message ${role}`;
  if (role === 'assistant' && allowDownload) {
    const avatar = document.createElement('div');
    avatar.className = 'message-avatar';
    avatar.textContent = 'த';
    row.append(avatar);
  }
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  row.append(bubble);
  if (role === 'assistant') {
    const downloadButton = document.createElement('button');
    downloadButton.className = 'artifact-download';
    downloadButton.type = 'button';
    downloadButton.textContent = 'Download .md';
    downloadButton.hidden = !text;
    downloadButton.addEventListener('click', () => downloadArtifact(bubble.textContent));
    row.append(downloadButton);
    bubble.downloadButton = downloadButton;
  }
  conversation.append(row);
  conversation.scrollTop = conversation.scrollHeight;
  return bubble;
}

function downloadArtifact(text) {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tamizhi-response.md';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderAttachments() {
  const list = $('#attachment-list');
  list.replaceChildren();
  list.classList.toggle('hidden', !attachedDocuments.length);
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
  const allowDownload = /\b(download|export|save as|markdown file|\.md)\b/i.test(message);
  const documents = attachedDocuments.slice();
  const visibleMessage = documents.length
    ? `${message}\n\nAttached: ${documents.map((document) => document.name).join(', ')}`
    : message;
  addMessage('user', visibleMessage);
  input.value = '';
  input.style.height = 'auto';
  sendButton.disabled = true;
  const responseBubble = addMessage('assistant', '', { allowDownload });
  try {
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, conversation_id: activeConversationId, documents }),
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
        if (responseBubble.downloadButton && responseBubble.textContent.trim()) {
          responseBubble.downloadButton.hidden = false;
        }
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

async function refreshStatus() {
  try {
    const response = await fetch('/api/status');
    const status = await response.json();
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
}

async function refreshConversations() {
  try {
    const response = await fetch('/api/conversations');
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not load chat history');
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
    const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not load this conversation');
    activeConversationId = data.id;
    clearMessages();
    welcome.classList.add('hidden');
    data.messages.forEach((message) => addMessage(message.role, message.content));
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
    const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || 'Could not delete this conversation');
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

document.querySelectorAll('.side-link').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
$('#new-chat').addEventListener('click', () => {
  activeConversationId = null;
  attachedDocuments = [];
  renderAttachments();
  clearMessages();
  welcome.classList.remove('hidden');
  setView('chat');
});
$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage(input.value);
});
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
$('#profile-open').addEventListener('click', () => $('#profile-dialog').showModal());
$('#profile-close').addEventListener('click', () => $('#profile-dialog').close());
$('#profile-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const response = await fetch('/api/profile', {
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
  await fetch('/api/auth/logout', { method: 'POST' });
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
    const response = await fetch('/api/train', {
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
window.setInterval(() => {
  if (document.body.classList.contains('signed-in')) refreshStatus();
}, 2500);
