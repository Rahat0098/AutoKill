package com.autokill.bridge;

import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.IInterface;
import android.os.Parcel;
import android.os.RemoteException;

/**
 * Stable Binder wire contract shared by the controller and engine APKs.
 *
 * This is the Java equivalent of the AIDL interface. It is kept as source in
 * both standalone APKs so the ARM64 development host does not need the x86
 * Android SDK aidl executable.
 */
public interface IEngineBridge extends IInterface {
    Bundle createTab(String tabId, String url, Bundle options) throws RemoteException;
    Bundle navigate(String tabId, String url) throws RemoteException;
    Bundle action(String tabId, String action, Bundle args) throws RemoteException;
    Bundle closeTab(String tabId) throws RemoteException;
    Bundle status() throws RemoteException;
    Bundle pollEvents() throws RemoteException;

    abstract class Stub extends Binder implements IEngineBridge {
        private static final String DESCRIPTOR = "com.autokill.bridge.IEngineBridge";
        private static final int CREATE_TAB = 1;
        private static final int NAVIGATE = 2;
        private static final int ACTION = 3;
        private static final int CLOSE_TAB = 4;
        private static final int STATUS = 5;
        private static final int POLL_EVENTS = 6;

        public Stub() {
            attachInterface(this, DESCRIPTOR);
        }

        public static IEngineBridge asInterface(IBinder binder) {
            if (binder == null) return null;
            IInterface local = binder.queryLocalInterface(DESCRIPTOR);
            if (local instanceof IEngineBridge) return (IEngineBridge) local;
            return new Proxy(binder);
        }

        @Override
        public IBinder asBinder() {
            return this;
        }

        @Override
        protected boolean onTransact(int code, Parcel data, Parcel reply, int flags)
                throws RemoteException {
            if (code == INTERFACE_TRANSACTION) {
                reply.writeString(DESCRIPTOR);
                return true;
            }
            data.enforceInterface(DESCRIPTOR);
            Bundle result;
            switch (code) {
                case CREATE_TAB:
                    result = createTab(data.readString(), data.readString(), readBundle(data));
                    break;
                case NAVIGATE:
                    result = navigate(data.readString(), data.readString());
                    break;
                case ACTION:
                    result = action(data.readString(), data.readString(), readBundle(data));
                    break;
                case CLOSE_TAB:
                    result = closeTab(data.readString());
                    break;
                case STATUS:
                    result = status();
                    break;
                case POLL_EVENTS:
                    result = pollEvents();
                    break;
                default:
                    return super.onTransact(code, data, reply, flags);
            }
            reply.writeNoException();
            writeBundle(reply, result);
            return true;
        }

        private static Bundle readBundle(Parcel parcel) {
            return parcel.readInt() == 0 ? null : Bundle.CREATOR.createFromParcel(parcel);
        }

        private static void writeBundle(Parcel parcel, Bundle bundle) {
            if (bundle == null) {
                parcel.writeInt(0);
            } else {
                parcel.writeInt(1);
                bundle.writeToParcel(parcel, 0);
            }
        }

        private static final class Proxy implements IEngineBridge {
            private final IBinder remote;

            Proxy(IBinder remote) {
                this.remote = remote;
            }

            @Override
            public IBinder asBinder() {
                return remote;
            }

            @Override
            public Bundle createTab(String tabId, String url, Bundle options)
                    throws RemoteException {
                Parcel data = Parcel.obtain();
                Parcel reply = Parcel.obtain();
                try {
                    data.writeInterfaceToken(DESCRIPTOR);
                    data.writeString(tabId);
                    data.writeString(url);
                    writeBundle(data, options);
                    remote.transact(CREATE_TAB, data, reply, 0);
                    reply.readException();
                    return readBundle(reply);
                } finally {
                    data.recycle();
                    reply.recycle();
                }
            }

            @Override
            public Bundle navigate(String tabId, String url) throws RemoteException {
                Parcel data = Parcel.obtain();
                Parcel reply = Parcel.obtain();
                try {
                    data.writeInterfaceToken(DESCRIPTOR);
                    data.writeString(tabId);
                    data.writeString(url);
                    remote.transact(NAVIGATE, data, reply, 0);
                    reply.readException();
                    return readBundle(reply);
                } finally {
                    data.recycle();
                    reply.recycle();
                }
            }

            @Override
            public Bundle action(String tabId, String action, Bundle args)
                    throws RemoteException {
                Parcel data = Parcel.obtain();
                Parcel reply = Parcel.obtain();
                try {
                    data.writeInterfaceToken(DESCRIPTOR);
                    data.writeString(tabId);
                    data.writeString(action);
                    writeBundle(data, args);
                    remote.transact(ACTION, data, reply, 0);
                    reply.readException();
                    return readBundle(reply);
                } finally {
                    data.recycle();
                    reply.recycle();
                }
            }

            @Override
            public Bundle closeTab(String tabId) throws RemoteException {
                Parcel data = Parcel.obtain();
                Parcel reply = Parcel.obtain();
                try {
                    data.writeInterfaceToken(DESCRIPTOR);
                    data.writeString(tabId);
                    remote.transact(CLOSE_TAB, data, reply, 0);
                    reply.readException();
                    return readBundle(reply);
                } finally {
                    data.recycle();
                    reply.recycle();
                }
            }

            @Override
            public Bundle status() throws RemoteException {
                return noArg(STATUS);
            }

            @Override
            public Bundle pollEvents() throws RemoteException {
                return noArg(POLL_EVENTS);
            }

            private Bundle noArg(int code) throws RemoteException {
                Parcel data = Parcel.obtain();
                Parcel reply = Parcel.obtain();
                try {
                    data.writeInterfaceToken(DESCRIPTOR);
                    remote.transact(code, data, reply, 0);
                    reply.readException();
                    return readBundle(reply);
                } finally {
                    data.recycle();
                    reply.recycle();
                }
            }
        }
    }
}
