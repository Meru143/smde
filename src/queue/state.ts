let queueHealthy = false;

export const setQueueHealthy = (value: boolean): void => {
  queueHealthy = value;
};

export const isQueueHealthy = (): boolean => queueHealthy;
