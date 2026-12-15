namespace Api.IntegrationTests;

public sealed class TestWebAppFactoryGuardTests
{
    [Theory]
    [InlineData("Host=localhost;Port=5434;Database=aiclassroom;Username=u;Password=p")]
    [InlineData("Host=localhost;Port=5434;Database=aiclassroom_phase6_test;Username=u;Password=p")]
    [InlineData("Host=localhost;Port=5434;Database=aiclassroom_production;Username=u;Password=p")]
    public void ValidateTestEnvironment_rejects_forbidden_databases(string forbiddenConn)
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestWebAppFactory.ValidateTestEnvironment(
                forbiddenConn,
                "localhost:6379,password=redis_dev_pwd,defaultDatabase=6"));
    }

    [Theory]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=0")]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=1")]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=2")]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=3")]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=4")]
    [InlineData("localhost:6379,password=redis_dev_pwd,defaultDatabase=5")]
    [InlineData("localhost:6379,password=redis_dev_pwd")]
    public void ValidateTestEnvironment_rejects_shared_redis_databases(string forbiddenRedis)
    {
        Assert.Throws<InvalidOperationException>(() =>
            TestWebAppFactory.ValidateTestEnvironment(
                "Host=localhost;Port=5434;Database=aiclassroom_it_test;Username=u;Password=p",
                forbiddenRedis));
    }
}
