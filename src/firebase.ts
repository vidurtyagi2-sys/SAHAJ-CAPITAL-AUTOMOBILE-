// Import the functions you need from the SDKs you need
import { initializeApp, getApps, getApp } from "firebase/app";
import { getAnalytics, isSupported, Analytics } from "firebase/analytics";
import { getFirestore, Firestore } from "firebase/firestore";
import { getAuth, Auth } from "firebase/auth";
import { getDatabase, Database } from "firebase/database";

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
export const RTDB_URL = "https://sca-booking-9bbc3-default-rtdb.asia-southeast1.firebasedatabase.app";

export const firebaseConfig = {
  apiKey: "AIzaSyDKcRV1Qwj9iMJqzrhaTRhaur0bpPpL6bs",
  authDomain: "sca-booking-9bbc3.firebaseapp.com",
  projectId: "sca-booking-9bbc3",
  storageBucket: "sca-booking-9bbc3.firebasestorage.app",
  messagingSenderId: "258489321304",
  appId: "1:258489321304:web:5d9be2869384d4967c872d",
  measurementId: "G-QPBHZCN5TB",
  databaseURL: RTDB_URL,
};

// Initialize Firebase (singleton pattern to prevent duplicate app initialization)
export const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firestore Database & Firebase Authentication
export const db: Firestore = getFirestore(app);
export const auth: Auth = getAuth(app);

// Initialize Firebase Realtime Database with explicit URL
export const rtdb: Database = getDatabase(app, RTDB_URL);

// Initialize Analytics safely for browser runtime
export let analytics: Analytics | null = null;
if (typeof window !== "undefined") {
  isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {});
}

export default app;

