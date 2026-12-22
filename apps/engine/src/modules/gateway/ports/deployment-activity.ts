export abstract class DeploymentActivity {
  abstract countServersWithAppliedDelivery(): Promise<number>;
  abstract countServersWithAppliedNpcPlacement(): Promise<number>;
}
