/* Redux Toolkit store: auth, ui, sign-up form state and the RTK Query API cache. */
import { configureStore } from '@reduxjs/toolkit';
import auth from './slices/authSlice';
import ui from './slices/uiSlice';
import signup from './slices/signupSlice';
import offline from './slices/offlineSlice';
import { api } from './api';

export const store = configureStore({
  reducer: { auth, ui, signup, offline, [api.reducerPath]: api.reducer },
  middleware: gdm => gdm().concat(api.middleware),
});

// A different person on this phone must never see the last one's data: whenever the signed-in user changes
// (sign out, sign in as someone else, session ended), drop the whole API cache so every screen loads fresh.
let lastUser = store.getState().auth.user?.id || null;
store.subscribe(() => {
  const id = store.getState().auth.user?.id || null;
  if (id === lastUser) return;
  lastUser = id;
  store.dispatch(api.util.resetApiState());
});
