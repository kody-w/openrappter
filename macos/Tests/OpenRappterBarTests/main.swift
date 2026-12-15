import Foundation

print("OpenRappter — Test Suite")
print("========================================\n")

await runTestHarnessTests()
runDinoStatusIconTests()
try runAppConstantsTests()
try runRpcTypesTests()
try await runGatewayConnectionTests()
await runRpcClientContractTests()
await runProcessManagerTests()
await runAppViewModelTests()
await runHeartbeatMonitorTests()
await runSessionStoreTests()

printResults()
exitWithCode()
