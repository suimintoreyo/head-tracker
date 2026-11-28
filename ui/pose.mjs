const EYE_WIDTH_CM = 6.3;
const FOCAL_WIDTH = 1 / (2 * Math.tan(35 * Math.PI / 180));
const DEGREES = 180 / Math.PI;

function subtract(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function measure(landmarks, width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const points = [33, 263, 10, 152].map((index) => landmarks?.[index]);
  if (points.some((point) => !point || ![point.x, point.y, point.z].every(Number.isFinite))) {
    return null;
  }

  // MediaPipe の z は x と同じ幅基準。3 軸をピクセル単位に揃える。
  const [right, left, forehead, chin] = points.map(({ x, y, z }) => [x * width, y * height, z * width]);
  const eyes = subtract(left, right);
  const eyeLength = Math.hypot(...eyes);
  if (eyeLength < 1) return null;
  const xAxis = eyes.map((value) => value / eyeLength);
  const down = subtract(chin, forehead);
  const dot = down[0] * xAxis[0] + down[1] * xAxis[1] + down[2] * xAxis[2];
  const perpendicular = down.map((value, index) => value - dot * xAxis[index]);
  const downLength = Math.hypot(...perpendicular);
  if (downLength < 1) return null;
  const yAxis = perpendicular.map((value) => value / downLength);
  const zAxisDepth = xAxis[0] * yAxis[1] - xAxis[1] * yAxis[0];

  // Rz(roll) · Ry(yaw) · Rx(pitch) の角度を、顔の直交軸から得る。
  return {
    cx: (right[0] + left[0]) / (2 * width),
    cy: (right[1] + left[1]) / (2 * height),
    dist: eyeLength / width,
    yaw: -Math.asin(Math.max(-1, Math.min(1, xAxis[2]))),
    pitch: Math.atan2(yAxis[2], zAxisDepth),
    roll: Math.atan2(xAxis[1], xAxis[0]),
  };
}

function angleFromHome(angle, homeAngle) {
  const delta = angle - homeAngle;
  return Math.atan2(Math.sin(delta), Math.cos(delta)) * DEGREES;
}

export function createHeadPoseEstimator() {
  let home;
  return (landmarks, width, height) => {
    const pose = measure(landmarks, width, height);
    if (!pose) return null;
    home ??= pose;

    // X は画像の右、Y は上、Z はカメラから遠ざかる向きが正。距離は cm、角度は度。
    const cmPerWidth = EYE_WIDTH_CM / pose.dist;
    return {
      face: true,
      x: (pose.cx - home.cx) * cmPerWidth,
      y: (home.cy - pose.cy) * (height / width) * cmPerWidth,
      z: FOCAL_WIDTH * (cmPerWidth - EYE_WIDTH_CM / home.dist),
      yaw: angleFromHome(pose.yaw, home.yaw),
      pitch: angleFromHome(home.pitch, pose.pitch),
      roll: angleFromHome(pose.roll, home.roll),
    };
  };
}
