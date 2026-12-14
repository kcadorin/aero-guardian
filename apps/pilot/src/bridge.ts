/**
 * Typed access to the JSBridge that DJI Pilot 2 injects into its webview.
 * Every bridge method returns a JSON string: { code, message, data }.
 */

interface RawBridge {
  platformVerifyLicense(appId: string, appKey: string, license: string): string;
  platformIsVerified(): string;
  platformSetWorkspaceId(uuid: string): string;
  platformSetInformation(platformName: string, workspaceName: string, desc: string): string;
  platformGetRemoteControllerSN(): string;
  platformGetAircraftSN(): string;
  platformLoadComponent(name: string, param: string): string;
  platformIsComponentLoaded(name: string): string;
  platformUnloadComponent(name: string): string;
  thingGetConnectState(): string;
  thingConnect(username: string, password: string, callback: string): string;
}

declare global {
  interface Window {
    djiBridge?: RawBridge;
  }
}

interface BridgeResult<T> {
  code: number;
  message: string;
  data: T;
}

function parse<T>(raw: string): BridgeResult<T> {
  try {
    return JSON.parse(raw) as BridgeResult<T>;
  } catch {
    return { code: -1, message: `unparseable: ${raw}`, data: undefined as T };
  }
}

export class BridgeError extends Error {}

function call<T>(name: string, raw: string): T {
  const result = parse<T>(raw);
  if (result.code !== 0) throw new BridgeError(`${name}: ${result.message} (${result.code})`);
  return result.data;
}

export interface Bridge {
  readonly mock: boolean;
  verifyLicense(appId: string, appKey: string, license: string): boolean;
  setWorkspace(id: string, platformName: string, workspaceName: string): void;
  gatewaySn(): string;
  aircraftSn(): string | undefined;
  /** Loads or reconnects the MQTT module. callback is the name of a global function. */
  connectCloud(host: string, username: string, password: string, callback: string): void;
  cloudConnected(): boolean;
  /** Lets the cloud start and stop the stream through MQTT commands. */
  enableLiveOnDemand(statusCallback: string): void;
}

function real(b: RawBridge): Bridge {
  return {
    mock: false,
    verifyLicense(appId, appKey, license) {
      b.platformVerifyLicense(appId, appKey, license);
      return call<boolean>("platformIsVerified", b.platformIsVerified());
    },
    setWorkspace(id, platformName, workspaceName) {
      call("platformSetWorkspaceId", b.platformSetWorkspaceId(id));
      call("platformSetInformation", b.platformSetInformation(platformName, workspaceName, ""));
    },
    gatewaySn: () =>
      call<string>("platformGetRemoteControllerSN", b.platformGetRemoteControllerSN()),
    aircraftSn() {
      const result = parse<string>(b.platformGetAircraftSN());
      return result.code === 0 && result.data ? result.data : undefined;
    },
    connectCloud(host, username, password, callback) {
      const loaded = parse<boolean>(b.platformIsComponentLoaded("thing")).data === true;
      if (loaded) {
        // Credentials rotate on every page load; hand the module the new ones.
        call("thingConnect", b.thingConnect(username, password, callback));
        return;
      }
      const param = JSON.stringify({ host, username, password, connectCallback: callback });
      call("platformLoadComponent(thing)", b.platformLoadComponent("thing", param));
    },
    cloudConnected: () => parse<boolean>(b.thingGetConnectState()).data === true,
    enableLiveOnDemand(statusCallback) {
      if (parse<boolean>(b.platformIsComponentLoaded("liveshare")).data === true) return;
      const param = JSON.stringify({ videoPublishType: "video-on-demand", statusCallback });
      call("platformLoadComponent(liveshare)", b.platformLoadComponent("liveshare", param));
    },
  };
}

/** Stand-in for a desktop browser: ?mock=<controller SN>,<aircraft SN>. */
function mock(sns: string): Bridge {
  const [gateway = "MOCKRC000001", aircraft] = sns.split(",");
  return {
    mock: true,
    verifyLicense: () => true,
    setWorkspace() {},
    gatewaySn: () => gateway,
    aircraftSn: () => aircraft || undefined,
    connectCloud() {},
    cloudConnected: () => false,
    enableLiveOnDemand() {},
  };
}

export function getBridge(): Bridge | null {
  if (window.djiBridge) return real(window.djiBridge);
  const sns = new URLSearchParams(location.search).get("mock");
  return sns !== null ? mock(sns) : null;
}
