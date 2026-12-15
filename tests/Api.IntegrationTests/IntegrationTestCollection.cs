namespace Api.IntegrationTests;

[CollectionDefinition("IntegrationTests")]
public sealed class IntegrationTestCollection : ICollectionFixture<TestWebAppFactory>;
