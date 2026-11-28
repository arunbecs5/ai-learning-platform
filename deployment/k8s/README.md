# Local Kubernetes starter

Build images and load them into Kind:
```bash
docker build -t hr-agent-api:dev ./hr-agent-api
docker build -t hr-agent-ui:dev ./hr-agent-ui
kind load docker-image hr-agent-api:dev hr-agent-ui:dev
kubectl apply -f deployment/k8s/namespace.yaml
kubectl apply -f deployment/k8s/postgres.yaml
kubectl apply -f deployment/k8s/qdrant.yaml
kubectl apply -f deployment/k8s/api.yaml
kubectl apply -f deployment/k8s/ui.yaml
```
This is a development starter only. Add ConfigMaps/Secrets, init migrations, readiness/liveness probes, resource requests/limits, HPA, ingress, TLS, NetworkPolicies, backup/restore, and production storage classes before production use.
