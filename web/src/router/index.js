import { createRouter, createWebHistory } from 'vue-router'
import Home from '../views/Home.vue'
import Auth from '../views/Auth.vue'
import { requireAuth } from '../utils/auth.js'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/home' },
    { path: '/home', component: Home },
    { path: '/login', name: 'login', component: Auth, meta: { public: true } },
    { path: '/register', name: 'register', component: Auth, meta: { public: true } },
    { path: '/:pathMatch(.*)*', redirect: '/home' },
  ],
})
router.beforeEach(requireAuth)
export default router
