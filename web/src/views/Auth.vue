<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { login, register, validateAccount } from '../utils/auth.js'
const route = useRoute(), router = useRouter()
const isRegister = computed(() => route.name === 'register')
const username = ref(''), password = ref(''), confirmation = ref(''), busy = ref(false), error = ref('')
watch(() => route.name, () => { password.value = ''; confirmation.value = ''; error.value = '' })
async function submit() {
  if (busy.value) return
  error.value = isRegister.value ? validateAccount(username.value, password.value, confirmation.value) : !username.value || !password.value ? '请输入用户名和密码' : ''
  if (error.value) return
  busy.value = true
  try {
    if (isRegister.value) {
      await register(username.value, password.value)
      password.value = ''; confirmation.value = ''
      await router.replace({ name: 'login', query: { registered: '1' } })
    } else {
      await login(username.value, password.value)
      password.value = ''
      await router.replace('/home')
    }
  } catch (cause) { error.value = cause.message } finally { busy.value = false }
}
</script>
<template>
  <main class="auth-page">
    <section class="auth-card" :aria-busy="busy">
      <span class="auth-brand">画布编辑器</span>
      <h1>{{ isRegister ? '创建账号' : '登录' }}</h1>
      <p class="auth-description">{{ isRegister ? '创建账号，开始设计你的大屏。' : '登录后继续编辑你的大屏。' }}</p>
      <p v-if="route.query.registered && !isRegister" class="auth-success" role="status">注册成功，请登录。</p>
      <p v-if="route.query.changed && !isRegister" class="auth-success" role="status">密码修改成功，请使用新密码登录。</p>
      <p v-if="route.query.reason === 'unavailable'" role="alert">暂时无法验证登录状态，请确认后端服务可用。</p>
      <form @submit.prevent="submit">
        <fieldset :disabled="busy">
          <label for="auth-username">用户名</label>
          <input id="auth-username" v-model="username" autocomplete="username" maxlength="64" required placeholder="3–64 位字母、数字、下划线或连字符">
          <label for="auth-password">密码</label>
          <input id="auth-password" v-model="password" type="password" :autocomplete="isRegister ? 'new-password' : 'current-password'" required>
          <template v-if="isRegister">
            <p class="auth-description">密码长度为 10–72 字节。</p>
            <label for="auth-confirmation">确认密码</label>
            <input id="auth-confirmation" v-model="confirmation" type="password" autocomplete="new-password" required>
          </template>
          <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
          <button class="auth-submit" type="submit">{{ busy ? '请稍候…' : isRegister ? '注册' : '登录' }}</button>
        </fieldset>
      </form>
      <RouterLink v-if="!busy" :to="isRegister ? '/login' : '/register'">{{ isRegister ? '已有账号，去登录' : '还没有账号？注册' }}</RouterLink>
    </section>
  </main>
</template>
<style scoped>
.auth-page { min-height: 100dvh; display: grid; place-items: center; padding: 24px; box-sizing: border-box; background: var(--bg); color: var(--text); }
.auth-card { width: min(100%, 380px); box-sizing: border-box; padding: 32px; border: 1px solid var(--border); border-radius: 16px; background: var(--surface); }
.auth-brand, .auth-description { color: var(--text-muted); font-size: 13px; }
h1 { font-size: 24px; margin: 20px 0 8px; }
fieldset { border: 0; padding: 0; margin: 22px 0; min-width: 0; }
label { display: block; margin: 16px 0 7px; font-size: 13px; }
input { width: 100%; box-sizing: border-box; padding: 11px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--text); font: inherit; }
.auth-submit { width: 100%; margin-top: 22px; padding: 11px; border: 0; border-radius: 6px; background: var(--accent); color: white; cursor: pointer; font: inherit; }
.auth-error { color: #d14343; overflow-wrap: anywhere; font-size: 13px; }
.auth-success { color: var(--accent); font-size: 13px; }
a { color: var(--accent); font-size: 13px; }
input:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
