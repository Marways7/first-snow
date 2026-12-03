importScripts('/app/cutout.js');

self.onmessage = ({ data }) => {
  const { bitmap, marks, owner, time, aspect, size } = data;
  try {
    const cutout = cutHand(bitmap, marks);
    self.postMessage({ cutout, owner, time, aspect, size, tip: marks[8] }, [cutout.image]);
  } finally {
    bitmap.close();
  }
};
