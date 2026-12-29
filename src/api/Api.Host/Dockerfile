FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY Directory.Build.props ./
COPY Shared.Kernel/Shared.Kernel.csproj Shared.Kernel/
COPY Api.Host/Api.Host.csproj Api.Host/
COPY Modules/Auth/Modules.Auth.csproj Modules/Auth/
COPY Modules/Classroom/Modules.Classroom.csproj Modules/Classroom/
COPY Modules/QuestionBank/Modules.QuestionBank.csproj Modules/QuestionBank/
COPY Modules/Exam/Modules.Exam.csproj Modules/Exam/
COPY Modules/LearningPath/Modules.LearningPath.csproj Modules/LearningPath/
COPY Modules/Analytics/Modules.Analytics.csproj Modules/Analytics/

RUN dotnet restore Api.Host/Api.Host.csproj

COPY Shared.Kernel/ Shared.Kernel/
COPY Api.Host/ Api.Host/
COPY Modules/ Modules/
RUN dotnet publish Api.Host/Api.Host.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0-noble AS runtime
WORKDIR /app
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/storage
ENV ASPNETCORE_URLS=http://+:8080 \
    DOTNET_EnableDiagnostics=0
COPY --from=build /app/publish .
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 CMD curl -fsS http://127.0.0.1:8080/health || exit 1
ENTRYPOINT ["dotnet", "Api.Host.dll"]
