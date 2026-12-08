<script setup>
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElDialog } from 'element-plus'
import { authState, changePassword, logout, validateAccount, uploadAvatar } from '../../utils/auth.js'
const router = useRouter()
const visible = ref(false), busy = ref(false), error = ref('')
const oldPassword = ref(''), newPassword = ref(''), confirmation = ref('')
const avatarInput = ref(null), avatarFailed = ref(false), notice = ref('')
watch(() => authState.user?.avatar_url, () => { avatarFailed.value = false })
async function selectAvatar(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || busy.value) return
  busy.value = true; error.value = ''; notice.value = '正在上传头像…'
  try { await uploadAvatar(file); avatarFailed.value = false; notice.value = '头像已更新' }
  catch (cause) { notice.value = ''; error.value = cause.message }
  finally { busy.value = false }
}
function reset() { oldPassword.value = ''; newPassword.value = ''; confirmation.value = ''; error.value = '' }
async function submit() {
  if (busy.value) return
  error.value = validateAccount(authState.user?.username || 'user', newPassword.value, confirmation.value)
  if (!oldPassword.value) error.value = '请输入原密码'
  if (oldPassword.value === newPassword.value) error.value = '新密码不能与原密码相同'
  if (error.value) return
  busy.value = true
  try {
    await changePassword(oldPassword.value, newPassword.value)
    visible.value = false
    reset()
    await router.replace({ name: 'login', query: { changed: '1' } })
  } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
async function exit() {
  if (busy.value) return
  busy.value = true; error.value = ''
  try { await logout(); await router.replace('/login') } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
</script>
<template>
  <div class="account-menu" aria-label="账号操作">
    <button class="avatar-button" type="button" :disabled="busy" aria-label="上传用户头像" title="点击更换头像，最大 5MB" @click="avatarInput?.click()">
      <img v-if="authState.user?.avatar_url && !avatarFailed" :src="authState.user.avatar_url" alt="用户头像" @error="avatarFailed = true">
      <span v-else aria-hidden="true">{{ (authState.user?.username || '用').slice(0, 1).toUpperCase() }}</span>
    </button>
    <input ref="avatarInput" class="avatar-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="选择用户头像图片" :disabled="busy" @change="selectAvatar">
    <span class="account-name" :title="authState.user?.username">{{ authState.user?.username || '当前账号' }}</span>
    <span v-if="notice" class="avatar-notice" role="status">{{ notice }}</span>
    <button type="button" :disabled="busy" @click="reset(); visible = true">修改密码</button>
    <button type="button" :disabled="busy" @click="exit">退出登录</button>
    <span v-if="error && !visible" class="account-error" role="alert">{{ error }}</span>
    <ElDialog v-model="visible" title="修改密码" width="min(420px, calc(100vw - 32px))" append-to-body :close-on-click-modal="!busy" :close-on-press-escape="!busy" :show-close="!busy" @closed="reset">
      <form class="password-form" @submit.prevent="submit">
        <fieldset :disabled="busy">
          <label for="account-old-password">原密码</label>
          <input id="account-old-password" v-model="oldPassword" type="password" autocomplete="current-password" required>
          <label for="account-new-password">新密码</label>
          <input id="account-new-password" v-model="newPassword" type="password" autocomplete="new-password" required>
          <p>新密码须为 10–72 字节，修改后所有设备都需重新登录。</p>
          <label for="account-confirm-password">确认新密码</label>
          <input id="account-confirm-password" v-model="confirmation" type="password" autocomplete="new-password" required>
          <p v-if="error" class="account-error" role="alert">{{ error }}</p>
          <div class="password-actions"><button type="button" @click="visible = false">取消</button><button type="submit">{{ busy ? '正在提交…' : '保存新密码' }}</button></div>
        </fieldset>
      </form>
    </ElDialog>
  </div>
</template>
<style scoped>
.account-menu { display: flex; align-items: center; gap: 8px; font-size: 12px; flex-shrink: 0; }
.account-menu .avatar-button { width: 32px; height: 32px; padding: 0; border-radius: 50%; overflow: hidden; display: grid; place-items: center; background: var(--accent-bg); color: var(--accent); }
.avatar-button img { width: 100%; height: 100%; object-fit: cover; }
.avatar-input { display: none; }
.avatar-notice { color: var(--text-muted); }
.account-name { max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button, input { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 5px; padding: 6px 8px; }
button { cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
label { display: block; margin: 14px 0 6px; }
input { width: 100%; box-sizing: border-box; padding: 10px; }
p { font-size: 12px; color: var(--text-muted); }
.account-error { color: #d14343; overflow-wrap: anywhere; }
.password-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
</style>
