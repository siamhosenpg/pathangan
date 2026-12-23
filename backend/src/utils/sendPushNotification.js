import { Expo } from "expo-server-sdk";
import { removeDeadPushToken } from "../services/sessionService.js";

const expo = new Expo({
  accessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
});

export const sendPushNotification = async ({
  pushToken,
  title,
  body,
  data = {},
  imageUrl = null,
}) => {
  try {
    if (!Expo.isExpoPushToken(pushToken)) {
      await removeDeadPushToken(pushToken);
      return;
    }

    const message = {
      to: pushToken,
      sound: "default",
      title,
      body,
      data,
      priority: "high",
      channelId: "default",
      ...(imageUrl && {
        richContent: { image: imageUrl },
        mutableContent: true,
      }),
    };

    const tickets = await expo.sendPushNotificationsAsync([message]);

    for (const ticket of tickets) {
      if (ticket.status !== "error") continue;
      console.error("Push ticket error:", ticket.message, ticket.details);

      if (ticket.details?.error === "DeviceNotRegistered") {
        await removeDeadPushToken(pushToken);
      }
    }
  } catch (err) {
    console.error("Push notification error:", err);
  }
};
